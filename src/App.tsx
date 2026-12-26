import React, {
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  Suspense,
  useDeferredValue,
  memo,
} from "react";
import { LazyMotion, MotionConfig, AnimatePresence, m } from "motion/react";
import { getFirestoreDb, isFirebaseConfigured, loadFirestoreModule } from "./lib/firebase";
import { Recipe, MealPlanEntry, RecipeFilters, RecipeCollection } from "./types";
import RecipeCard from "./components/RecipeCard";
import CookbookLogo from "./components/CookbookLogo";
import { OfflineIndicator } from "./components/OfflineIndicator";
import { APP_VERSION, BUILD_DATE, BUILD_ID } from "./version";
import { useBodyScrollLock } from "./hooks/useBodyScrollLock";
import { useDialogFocusTrap } from "./hooks/useDialogFocusTrap";
import { getMealTypeButtonColor } from "./lib/utils";
import { lazyWithRetry, ViewErrorBoundary } from "./lib/lazyWithRetry";
import {
  useAppRoute,
  buildRecipePath,
  buildCollectionPath,
  buildEditRecipePath,
  buildDiscoverSearchPath,
} from "./lib/router";
import {
  buildRecipeSlugMap,
  buildCollectionSlugMap,
  getRecipeSlug,
  generateUniqueSlug,
  findRecipeBySlugOrId,
  getCollectionSlug,
  findCollectionBySlugOrId,
} from "./lib/slugs";
import {
  buildWeightedRecipeSearchIndex,
  scoreRecipeSearchMatch,
  type WeightedRecipeSearchEntry,
} from "./lib/recipeSearch";
import { sanitizeIngredientForStorage } from "./lib/ingredientSanitizer";
import { formatLocalDateKey } from "./lib/dateKeys";
import { APPLE_SEGMENT_SPRING } from "./lib/motionPresets";
import {
  BookOpen,
  Plus,
  Search,
  SlidersHorizontal,
  Calendar,
  X,
  Moon,
  Sun,
  Download,
  Upload,
  RefreshCw,
  LogOut,
  PanelLeft,
  LayoutGrid,
  List,
  Lock,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Bookmark,
  Trash2,
  Check,
  Loader2,
  Link2,
  Sparkles,
  Scale,
  Clock,
} from "lucide-react";

const loadMotionFeatures = () => import("./lib/motionFeatures").then((mod) => mod.default);
const loadRecipeModal = () => import("./components/RecipeModal");

const RecipeModal = lazyWithRetry(loadRecipeModal, "recipe-modal");
const MealPlanner = lazyWithRetry(() => import("./components/MealPlanner"), "meal-planner");
const RecipeFormModal = lazyWithRetry(() => import("./components/RecipeFormModal"), "recipe-form");
const CollectionPickerModal = lazyWithRetry(
  () => import("./components/CollectionPickerModal"),
  "collection-picker"
);
const PWAInstallPopup = lazyWithRetry(
  () => import("./components/PWAInstallPopup").then((mod) => ({ default: mod.PWAInstallPopup })),
  "pwa-install-popup"
);
const PWAInstallButton = lazyWithRetry(
  () => import("./components/PWAInstallButton").then((mod) => ({ default: mod.PWAInstallButton })),
  "pwa-install-button"
);

const INITIAL_FILTERS: RecipeFilters = {
  searchQuery: "",
  cuisine: "All",
  mealType: "All",
  maxCookingTime: 9999,
};

const PAGE_SIZE = 24;
const FIRESTORE_WRITE_ACK_TIMEOUT_MS = 2_500;
const INSTALL_PROMPT_RESOLVED_KEY = "cookbook_install_prompt_resolved";

const CUISINES = [
  "All",
  "Desi",
  "Persian",
  "Middle Eastern",
  "American",
  "Italian",
  "Mexican",
  "Asian",
  "Thai",
  "Mediterranean",
  "French",
  "Japanese",
  "Caribbean",
  "Other",
];

const MEAL_TYPE_CHIPS = ["Main", "Starter", "Side", "Dessert", "Snack", "Drink"] as const;
const VALID_MEAL_TYPES = new Set<string>(MEAL_TYPE_CHIPS);

const MAX_COOKING_TIME_OPTIONS = [
  { label: "Any time", value: 9999 },
  { label: "≤ 15m", value: 15 },
  { label: "≤ 30m", value: 30 },
  { label: "≤ 60m", value: 60 },
] as const;

type SortOrder = "newest" | "quickest" | "az";

async function loadStarterRecipes(): Promise<Recipe[]> {
  const mod = await import("./data/starterRecipes");
  return mod.STARTER_RECIPES;
}

function isStandaloneDisplayMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Boolean(
      window.matchMedia?.("(display-mode: standalone)").matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}

function hasResolvedInstallPrompt(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return localStorage.getItem(INSTALL_PROMPT_RESOLVED_KEY) === "true";
  } catch {
    return false;
  }
}

function scrollToTopSmooth(): void {
  if (typeof window === "undefined") return;
  const prefersReduced =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: prefersReduced ? "auto" : "smooth" });
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === "QuotaExceededError" ||
    e.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    e.code === 22 ||
    e.code === 1014
  );
}

function safeLocalStorageSet(
  key: string,
  value: string,
  onQuotaError?: (message: string) => void
): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err) {
    if (isQuotaExceededError(err) && onQuotaError) {
      onQuotaError(
        "Browser storage is full — changes could not be cached locally. Try removing large uploaded photos or exporting a JSON backup."
      );
    }
    return false;
  }
}

/**
 * Persists a lightweight snapshot of Firestore recipes to localStorage during idle time
 * (stripping large base64 data URLs) so repeat visits paint the recipe grid immediately
 * while Firebase loads asynchronously in the background.
 */
function persistLightweightRecipesCache(list: Recipe[]): void {
  try {
    const compact = list.map((recipe) => {
      if (
        typeof recipe.imageUrl === "string" &&
        recipe.imageUrl.startsWith("data:") &&
        recipe.imageUrl.length > 2048
      ) {
        return { ...recipe, imageUrl: "" };
      }
      return recipe;
    });
    const serialized = JSON.stringify(compact);
    if (serialized.length <= 2_500_000) {
      localStorage.setItem("zest_recipes", serialized);
    }
  } catch {
    // Non-fatal: Firestore IndexedDB remains authoritative
  }
}

function scheduleIdleTask(fn: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const win = window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof win.requestIdleCallback === "function") {
    const id = win.requestIdleCallback(fn, { timeout: 2000 });
    return () => win.cancelIdleCallback?.(id);
  }
  const timer = window.setTimeout(fn, 600);
  return () => window.clearTimeout(timer);
}

/**
 * Resolves Firestore writes without hanging UI spinners when offline or on flaky kitchen Wi-Fi.
 * With persistentLocalCache, writes commit to IndexedDB immediately while the network ACK
 * promise stays pending until connectivity returns.
 */
async function commitFirestoreWrite(
  writePromise: Promise<unknown>,
  onOfflineQueued: () => void,
  ackTimeoutMs = FIRESTORE_WRITE_ACK_TIMEOUT_MS
): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    onOfflineQueued();
    void writePromise.catch((err) => {
      console.warn("Deferred offline Firestore write failed:", err);
    });
    return;
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;

  const timeoutPromise = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve("timeout");
    }, ackTimeoutMs);
  });

  try {
    const outcome = await Promise.race([
      writePromise.then(() => "done" as const),
      timeoutPromise,
    ]);
    if (outcome === "timeout") {
      onOfflineQueued();
      void writePromise.catch((err) => {
        console.warn("Background Firestore write sync error:", err);
      });
    }
  } finally {
    if (timer !== null && !timedOut) {
      clearTimeout(timer);
    }
  }
}

function validateImportedRecipe(raw: unknown): Omit<Recipe, "id" | "createdAt"> & { createdAt?: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const title = typeof item.title === "string" ? item.title.trim() : "";
  if (!title) return null;
  if (!Array.isArray(item.ingredients) || !Array.isArray(item.instructions)) return null;

  const ingredients = item.ingredients
    .filter(
      (ing): ing is Record<string, unknown> =>
        Boolean(ing) && typeof ing === "object" && typeof (ing as any).name === "string" && (ing as any).name.trim().length > 0
    )
    .map((ing) =>
      sanitizeIngredientForStorage({
        name: String(ing.name),
        amount: typeof ing.amount === "number" && Number.isFinite(ing.amount) && ing.amount >= 0 ? ing.amount : 0,
        unit: typeof ing.unit === "string" ? ing.unit : "",
        ...(typeof ing.group === "string" && ing.group.trim() ? { group: ing.group.trim() } : {}),
        ...(typeof ing.gramAmount === "number" && Number.isFinite(ing.gramAmount) && ing.gramAmount > 0
          ? {
              gramAmount: ing.gramAmount,
              ...(ing.gramSource === "source" ? { gramSource: "source" as const } : {}),
            }
          : {}),
        ...(typeof ing.volumeAmount === "number" &&
        Number.isFinite(ing.volumeAmount) &&
        ing.volumeAmount > 0 &&
        typeof ing.volumeUnit === "string" &&
        ing.volumeUnit.trim()
          ? {
              volumeAmount: ing.volumeAmount,
              volumeUnit: ing.volumeUnit.trim(),
              ...(ing.volumeSource === "source" ? { volumeSource: "source" as const } : {}),
            }
          : {}),
      })
    );

  const instructions = item.instructions
    .filter((step): step is string => typeof step === "string" && step.trim().length > 0)
    .map((step) => step.trim());

  if (ingredients.length === 0 || instructions.length === 0) return null;

  const rawMealType = typeof item.mealType === "string" ? item.mealType.trim() : "";
  const mealType = (VALID_MEAL_TYPES.has(rawMealType) ? rawMealType : "Main") as Recipe["mealType"];
  const rawCuisine = typeof item.cuisine === "string" && item.cuisine.trim() ? item.cuisine.trim() : "Other";
  const cookingTime =
    typeof item.cookingTime === "number" && Number.isFinite(item.cookingTime) && item.cookingTime > 0
      ? Math.min(5999, Math.round(item.cookingTime))
      : 30;
  const servings =
    typeof item.servings === "number" && Number.isFinite(item.servings) && item.servings > 0
      ? Math.max(1, Math.round(item.servings))
      : 4;

  const nutritionRaw = item.nutrition as Record<string, unknown> | undefined;
  const nutrition =
    nutritionRaw &&
    typeof nutritionRaw === "object" &&
    typeof nutritionRaw.calories === "number" &&
    Number.isFinite(nutritionRaw.calories) &&
    typeof nutritionRaw.protein === "number" &&
    Number.isFinite(nutritionRaw.protein) &&
    typeof nutritionRaw.carbs === "number" &&
    Number.isFinite(nutritionRaw.carbs) &&
    typeof nutritionRaw.fat === "number" &&
    Number.isFinite(nutritionRaw.fat)
      ? {
          calories: Math.max(0, Math.round(nutritionRaw.calories)),
          protein: Math.max(0, Math.round(nutritionRaw.protein)),
          carbs: Math.max(0, Math.round(nutritionRaw.carbs)),
          fat: Math.max(0, Math.round(nutritionRaw.fat)),
        }
      : undefined;

  return {
    title,
    description: typeof item.description === "string" ? item.description.trim() : "",
    cuisine: rawCuisine,
    mealType,
    cookingTime,
    servings,
    ingredients,
    instructions,
    imageUrl: typeof item.imageUrl === "string" ? item.imageUrl.trim() : "",
    sourceUrl: typeof item.sourceUrl === "string" ? item.sourceUrl.trim() : "",
    notes: typeof item.notes === "string" ? item.notes.trim() : "",
    ...(typeof item.slug === "string" && item.slug.trim() ? { slug: item.slug.trim() } : {}),
    ...(Array.isArray(item.previousSlugs)
      ? {
          previousSlugs: item.previousSlugs.filter(
            (s): s is string => typeof s === "string" && s.trim().length > 0
          ),
        }
      : {}),
    ...(item.defaultUnitSystem === "grams" || item.defaultUnitSystem === "volume"
      ? { defaultUnitSystem: item.defaultUnitSystem }
      : {}),
    ...(nutrition ? { nutrition } : {}),
    ...(typeof item.createdAt === "string" && item.createdAt.trim()
      ? { createdAt: item.createdAt.trim() }
      : {}),
  };
}

function readCachedRecipes(): Recipe[] | null {
  try {
    const stored = localStorage.getItem("zest_recipes");
    if (stored === null) return null;
    const parsed = JSON.parse(stored);
    if (!Array.isArray(parsed)) return null;
    const valid: Recipe[] = [];
    for (const r of parsed) {
      if (
        !r ||
        typeof r !== "object" ||
        typeof (r as any).title !== "string" ||
        !Array.isArray((r as any).ingredients) ||
        !Array.isArray((r as any).instructions)
      ) {
        continue;
      }
      const cleanIngredients = (r as any).ingredients
        .filter((ing: any) => Boolean(ing) && typeof ing === "object" && typeof ing.name === "string")
        .map((ing: any) => sanitizeIngredientForStorage(ing));
      const cleanInstructions = (r as any).instructions.filter(
        (step: any): step is string => typeof step === "string"
      );
      valid.push({
        ...(r as Recipe),
        ingredients: cleanIngredients,
        instructions: cleanInstructions,
      });
    }
    if (parsed.length > 0 && valid.length === 0) return null;
    return valid;
  } catch {
    return null;
  }
}

function readCachedMeals(): MealPlanEntry[] | null {
  try {
    const stored = localStorage.getItem("zest_meals");
    if (stored === null) return null;
    const parsed = JSON.parse(stored);
    if (!Array.isArray(parsed)) return null;
    const valid = parsed.filter(
      (m): m is MealPlanEntry =>
        Boolean(m) &&
        typeof m === "object" &&
        typeof (m as any).date === "string" &&
        typeof (m as any).recipeId === "string"
    );
    if (parsed.length > 0 && valid.length === 0) return null;
    return valid;
  } catch {
    return null;
  }
}

interface SidebarContentProps {
  currentTab: "recipes" | "mealPlan" | "addRecipe";
  activeCollectionId: string | null;
  activeCuisine: string;
  recipesCount: number;
  mealPlanCount: number;
  collections: RecipeCollection[];
  recipeIdSet: Set<string>;
  topCuisines: Array<[string, number]>;
  isAdmin: boolean;
  isDarkMode: boolean;
  isStandalone: boolean;
  getSlugForCollection: (col: RecipeCollection) => string;
  onLogoClick: () => void;
  onOpenAdmin: () => void;
  onOpenLogin: () => void;
  onCloseMobileMenu: () => void;
  onNavigateAllRecipes: () => void;
  onNavigateMealPlan: () => void;
  onNavigateAddRecipe: () => void;
  onSelectCollection: (col: RecipeCollection, isActive: boolean) => void;
  onCreateCollection: (name: string) => Promise<void>;
  onToggleCuisine: (cuisineName: string) => void;
  onToggleDarkMode: () => void;
}

const SidebarContent = memo(function SidebarContent({
  currentTab,
  activeCollectionId,
  activeCuisine,
  recipesCount,
  mealPlanCount,
  collections,
  recipeIdSet,
  topCuisines,
  isAdmin,
  isDarkMode,
  isStandalone,
  getSlugForCollection,
  onLogoClick,
  onOpenAdmin,
  onOpenLogin,
  onCloseMobileMenu,
  onNavigateAllRecipes,
  onNavigateMealPlan,
  onNavigateAddRecipe,
  onSelectCollection,
  onCreateCollection,
  onToggleCuisine,
  onToggleDarkMode,
}: SidebarContentProps) {
  const [isAddingCollection, setIsAddingCollection] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground select-none">
      {/* Brand Header */}
      <div className="h-16 px-4 flex items-center justify-between border-b border-sidebar-border/60 shrink-0">
        <button
          type="button"
          onClick={onLogoClick}
          onDoubleClick={isAdmin ? onOpenAdmin : onOpenLogin}
          className="flex items-center gap-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg group cursor-pointer"
          title={
            isAdmin
              ? `Admin Active • v${APP_VERSION}\nDouble-click for Data Control`
              : "Cookbook — Home (Double-click to sign in)"
          }
        >
          <span className="w-9 h-9 text-foreground flex items-center justify-center shrink-0 transition-transform group-hover:scale-[1.03]">
            <CookbookLogo className="w-full h-full" />
          </span>
          <span className="flex flex-col">
            <span className="font-serif text-[22px] font-semibold tracking-[-0.01em] text-foreground leading-none">
              Cookbook
            </span>
            <span className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground mt-0.5">
              Kitchen Archive
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobileMenu}
          className="md:hidden min-w-11 min-h-11 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-sidebar-accent cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Sidebar Nav Groups */}
      <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-4 space-y-5">
        {/* Primary & Admin Kitchen Navigation */}
        <nav aria-label="Primary sidebar navigation" className="space-y-1">
          <div className="px-1 mb-2 flex items-center gap-2">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-primary/14 text-primary-dark text-[11px] font-bold uppercase tracking-[0.09em] whitespace-nowrap">
              Kitchen
            </span>
            <span className="flex-1 h-px bg-sidebar-border" aria-hidden="true" />
          </div>

          <button
            type="button"
            aria-current={currentTab === "recipes" && !activeCollectionId ? "page" : undefined}
            onClick={onNavigateAllRecipes}
            className={`w-full flex items-center justify-between gap-2.5 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-2.5 rounded-lg text-sm transition-colors cursor-pointer ${
              currentTab === "recipes" && !activeCollectionId
                ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground"
            }`}
          >
            <span className="flex items-center gap-2.5 truncate">
              <BookOpen className="w-4 h-4 shrink-0" />
              <span>All Recipes</span>
            </span>
            {recipesCount > 0 && (
              <span className="text-xs font-mono tabular-nums text-muted-foreground">
                {recipesCount}
              </span>
            )}
          </button>

          {isAdmin && (
            <>
              <button
                type="button"
                aria-current={currentTab === "mealPlan" ? "page" : undefined}
                onClick={onNavigateMealPlan}
                className={`w-full flex items-center justify-between gap-2.5 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-2.5 rounded-lg text-sm transition-colors cursor-pointer ${
                  currentTab === "mealPlan"
                    ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                    : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground"
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Calendar className="w-4 h-4 shrink-0" />
                  <span>Meal Planner</span>
                </span>
                {mealPlanCount > 0 && (
                  <span className="text-xs font-mono tabular-nums text-muted-foreground">
                    {mealPlanCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                aria-current={currentTab === "addRecipe" ? "page" : undefined}
                onClick={onNavigateAddRecipe}
                className={`w-full flex items-center gap-2.5 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-2.5 rounded-lg text-sm transition-colors cursor-pointer ${
                  currentTab === "addRecipe"
                    ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                    : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground"
                }`}
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Add Recipe</span>
              </button>
            </>
          )}
        </nav>

        {/* Custom Bookmarkable Collections */}
        <div className="space-y-1.5">
          <div className="px-1 mb-1.5 flex items-center gap-2">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-primary/14 text-primary-dark text-[11px] font-bold uppercase tracking-[0.09em] whitespace-nowrap">
              Collections
            </span>
            <span className="flex-1 h-px bg-sidebar-border" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setIsAddingCollection((v) => !v)}
              aria-expanded={isAddingCollection}
              className="min-w-11 min-h-11 -my-2 -mr-1.5 [@media(hover:hover)_and_(pointer:fine)]:min-w-0 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:my-0 [@media(hover:hover)_and_(pointer:fine)]:mr-0 [@media(hover:hover)_and_(pointer:fine)]:w-7 [@media(hover:hover)_and_(pointer:fine)]:h-7 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-sidebar-accent transition-colors cursor-pointer shrink-0"
              title="New collection"
              aria-label="Create new collection"
            >
              <Plus className="w-4 h-4 [@media(hover:hover)_and_(pointer:fine)]:w-3.5 [@media(hover:hover)_and_(pointer:fine)]:h-3.5" />
            </button>
          </div>

          {isAddingCollection && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newCollectionName.trim()) return;
                await onCreateCollection(newCollectionName);
                setNewCollectionName("");
                setIsAddingCollection(false);
              }}
              className="px-1 flex items-center gap-1.5"
            >
              <input
                type="text"
                aria-label="New collection name"
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                placeholder="e.g. Dinner Party"
                maxLength={60}
                autoFocus
                className="flex-1 min-w-0 h-11 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-2.5 rounded-lg bg-background border border-border text-base [@media(hover:hover)_and_(pointer:fine)]:text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/20"
              />
              <button
                type="submit"
                disabled={!newCollectionName.trim()}
                className="h-11 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-3 [@media(hover:hover)_and_(pointer:fine)]:px-2.5 rounded-lg bg-foreground text-background text-xs [@media(hover:hover)_and_(pointer:fine)]:text-[11px] font-medium hover:opacity-85 disabled:opacity-40 cursor-pointer shrink-0"
              >
                Add
              </button>
            </form>
          )}

          {collections.length === 0 && !isAddingCollection ? (
            <button
              type="button"
              onClick={() => setIsAddingCollection(true)}
              className="w-full min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 flex items-center gap-2 px-2.5 py-2 rounded-lg border border-dashed border-sidebar-border text-xs text-muted-foreground hover:text-foreground hover:border-foreground/30 transition-colors cursor-pointer text-left"
            >
              <Bookmark className="w-3.5 h-3.5 shrink-0 opacity-70" />
              <span className="truncate">New collection...</span>
            </button>
          ) : (
            <div className="space-y-0.5">
              {collections.map((col) => {
                const active = currentTab === "recipes" && activeCollectionId === col.id;
                const validCount = col.recipeIds.reduce(
                  (acc, id) => acc + (recipeIdSet.has(id) ? 1 : 0),
                  0
                );
                void getSlugForCollection(col);
                return (
                  <button
                    key={col.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => onSelectCollection(col, active)}
                    className={`w-full flex items-center justify-between gap-2 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-2.5 rounded-lg text-[13px] transition-colors cursor-pointer ${
                      active
                        ? "bg-sidebar-accent text-foreground font-medium"
                        : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Bookmark
                        className={`w-3.5 h-3.5 shrink-0 ${
                          active ? "fill-primary text-primary-dark" : ""
                        }`}
                      />
                      <span className="truncate">{col.name}</span>
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                      {validCount}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Dynamic Top Cuisines */}
        {topCuisines.length > 0 && (
          <div className="space-y-1">
            <div className="px-1 mb-2 flex items-center gap-2">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-primary/14 text-primary-dark text-[11px] font-bold uppercase tracking-[0.09em] whitespace-nowrap">
                Cuisines
              </span>
              <span className="flex-1 h-px bg-sidebar-border" aria-hidden="true" />
            </div>
            <div className="space-y-0.5">
              {topCuisines.map(([cuisineName, count]) => {
                const selected = currentTab === "recipes" && activeCuisine === cuisineName;
                return (
                  <button
                    key={cuisineName}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onToggleCuisine(cuisineName)}
                    className={`w-full flex items-center justify-between min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-2.5 rounded-lg text-[13px] transition-colors cursor-pointer ${
                      selected
                        ? "bg-sidebar-accent text-foreground font-medium"
                        : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground"
                    }`}
                  >
                    <span className="truncate">{cuisineName}</span>
                    <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Utility Footer */}
      <div className="px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] border-t border-sidebar-border/80 space-y-1 shrink-0">
        {!isStandalone && (
          <Suspense fallback={null}>
            <PWAInstallButton variant="sidebar" onAction={onCloseMobileMenu} />
          </Suspense>
        )}

        <button
          type="button"
          onClick={onToggleDarkMode}
          className="w-full flex items-center justify-between min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-2.5 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-sidebar-accent transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2">
            {isDarkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{isDarkMode ? "Light Mode" : "Dark Mode"}</span>
          </span>
        </button>

        {isAdmin ? (
          <button
            type="button"
            onClick={() => {
              onOpenAdmin();
              onCloseMobileMenu();
            }}
            className="w-full flex items-center justify-between min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-2.5 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-sidebar-accent transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Admin &amp; Data</span>
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              onOpenLogin();
              onCloseMobileMenu();
            }}
            className="w-full flex items-center justify-between min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-2.5 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-sidebar-accent transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Lock className="w-3.5 h-3.5" />
              <span>Chef Sign In</span>
            </span>
          </button>
        )}
      </div>
    </div>
  );
});

interface AdminPanelModalProps {
  isOpen: boolean;
  dialogRef: React.RefObject<HTMLDivElement | null>;
  isUsingLocalStorage: boolean;
  recipesCount: number;
  adminFeedback: string | null;
  isSyncingLocal: boolean;
  isBackfillingSlugs: boolean;
  isRegeneratingMeasurements: boolean;
  regenProgress: string | null;
  onClose: () => void;
  onExport: () => void;
  onImport: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSyncLocal: () => void;
  onBackfillSlugs: () => void;
  onRegenerateMeasurements: () => void;
  onLogout: () => void;
}

const AdminPanelModal = memo(function AdminPanelModal({
  isOpen,
  dialogRef,
  isUsingLocalStorage,
  recipesCount,
  adminFeedback,
  isSyncingLocal,
  isBackfillingSlugs,
  isRegeneratingMeasurements,
  regenProgress,
  onClose,
  onExport,
  onImport,
  onSyncLocal,
  onBackfillSlugs,
  onRegenerateMeasurements,
  onLogout,
}: AdminPanelModalProps) {
  const importFileInputRef = useRef<HTMLInputElement>(null);

  return (
    <AnimatePresence>
      {isOpen && (
        <m.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 bg-black/50 backdrop-blur-[2px] z-50 flex items-center justify-center p-4 print:hidden"
        >
          <m.div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Admin and Data Control"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.2 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain outline-none"
          >
            <div className="p-6 space-y-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg font-semibold text-foreground tracking-tight">
                      Admin &amp; Data Control
                    </h3>
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-secondary text-foreground font-medium">
                      v{APP_VERSION}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    Manage database sync, JSON backups, and session settings.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-w-11 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-w-0 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:w-9 [@media(hover:hover)_and_(pointer:fine)]:h-9 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer shrink-0"
                  aria-label="Close admin panel"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {adminFeedback && (
                <div
                  role="status"
                  aria-live="polite"
                  className="p-3 rounded-xl bg-primary/15 border border-primary/30 text-xs text-foreground font-medium"
                >
                  {adminFeedback}
                </div>
              )}

              <div className="space-y-2 p-3.5 rounded-xl bg-secondary/60 border border-border text-xs font-mono">
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">Database</span>
                  <span className="font-medium text-foreground flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-primary" />
                    {isUsingLocalStorage ? "Local Cache" : "Firestore Connected"}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">Recipes</span>
                  <span className="font-medium text-foreground">{recipesCount}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">Build</span>
                  <span className="text-muted-foreground">{BUILD_ID}</span>
                </div>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={onExport}
                  className="w-full min-h-11 flex items-center justify-between p-3 rounded-xl border border-border bg-background hover:bg-secondary/60 transition-colors text-xs font-medium text-foreground cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <Download className="w-4 h-4 text-muted-foreground" />
                    <span>Export Recipes (JSON Backup)</span>
                  </span>
                  <span className="text-muted-foreground">Download</span>
                </button>

                <div>
                  <button
                    type="button"
                    onClick={() => importFileInputRef.current?.click()}
                    className="w-full min-h-11 flex items-center justify-between p-3 rounded-xl border border-border bg-background hover:bg-secondary/60 transition-colors text-xs font-medium text-foreground cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <Upload className="w-4 h-4 text-muted-foreground" />
                      <span>Import Recipes (Backup JSON)</span>
                    </span>
                    <span className="text-muted-foreground">Upload</span>
                  </button>
                  <input
                    ref={importFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={onImport}
                    tabIndex={-1}
                    aria-hidden="true"
                    className="sr-only"
                  />
                </div>

                <button
                  type="button"
                  onClick={onSyncLocal}
                  disabled={isSyncingLocal}
                  className="w-full min-h-11 flex items-center justify-between p-3 rounded-xl border border-border bg-background hover:bg-secondary/60 transition-colors text-xs font-medium text-foreground cursor-pointer disabled:opacity-50"
                >
                  <span className="flex items-center gap-2.5">
                    <RefreshCw
                      className={`w-4 h-4 text-muted-foreground ${
                        isSyncingLocal ? "animate-spin" : ""
                      }`}
                    />
                    <span>Sync Local Storage to Cloud</span>
                  </span>
                  <span className="text-muted-foreground">Recover</span>
                </button>

                <button
                  type="button"
                  onClick={onBackfillSlugs}
                  disabled={isBackfillingSlugs}
                  className="w-full min-h-11 flex items-center justify-between p-3 rounded-xl border border-border bg-background hover:bg-secondary/60 transition-colors text-xs font-medium text-foreground cursor-pointer disabled:opacity-50"
                >
                  <span className="flex items-center gap-2.5">
                    <Link2
                      className={`w-4 h-4 text-muted-foreground ${
                        isBackfillingSlugs ? "animate-pulse" : ""
                      }`}
                    />
                    <span>Backfill Permanent URL Slugs</span>
                  </span>
                  <span className="text-muted-foreground">
                    {isBackfillingSlugs ? "Saving..." : "Run"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={onRegenerateMeasurements}
                  disabled={isRegeneratingMeasurements}
                  className="w-full min-h-11 flex items-center justify-between p-3 rounded-xl border border-border bg-background hover:bg-secondary/60 transition-colors text-xs font-medium text-foreground cursor-pointer disabled:opacity-50"
                >
                  <span className="flex items-center gap-2.5">
                    <Scale
                      className={`w-4 h-4 text-muted-foreground ${
                        isRegeneratingMeasurements ? "animate-pulse" : ""
                      }`}
                    />
                    <span>Regenerate Cups &amp; Gram Units</span>
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {isRegeneratingMeasurements ? regenProgress || "Running..." : "Run"}
                  </span>
                </button>
              </div>

              <div className="pt-4 border-t border-border flex items-center justify-between">
                <button
                  type="button"
                  onClick={onLogout}
                  className="min-h-11 flex items-center gap-1.5 py-2 -my-1 text-xs text-red-600 dark:text-red-400 hover:underline cursor-pointer font-medium"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-4 rounded-full bg-secondary hover:bg-secondary/80 text-xs font-medium text-foreground transition-colors cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
});

interface LoginModalProps {
  isOpen: boolean;
  dialogRef: React.RefObject<HTMLDivElement | null>;
  authError: string | null;
  onClearAuthError: () => void;
  onClose: () => void;
  onSubmitPasscode: (passcode: string) => void;
}

const LoginModal = memo(function LoginModal({
  isOpen,
  dialogRef,
  authError,
  onClearAuthError,
  onClose,
  onSubmitPasscode,
}: LoginModalProps) {
  const [passcode, setPasscode] = useState("");

  useEffect(() => {
    if (!isOpen) {
      setPasscode("");
    }
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen && (
        <m.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 bg-black/50 backdrop-blur-[2px] z-50 flex items-center justify-center p-4 print:hidden"
        >
          <m.div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Chef Sign In"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.2 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain outline-none"
          >
            <div className="p-6">
              <h3 className="text-lg font-semibold text-foreground tracking-tight mb-1">
                Chef Sign In
              </h3>
              <p className="text-xs text-muted-foreground mb-5">
                Enter the kitchen passcode to unlock editing, meal planning, and recipe importing.
              </p>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  onSubmitPasscode(passcode);
                }}
                className="space-y-4"
              >
                <div className="space-y-2">
                  <input
                    type="password"
                    aria-label="Kitchen passcode"
                    value={passcode}
                    onChange={(e) => {
                      setPasscode(e.target.value);
                      if (authError) onClearAuthError();
                    }}
                    placeholder="Enter passcode..."
                    aria-invalid={Boolean(authError)}
                    className={`w-full h-11 px-4 rounded-xl border bg-background text-foreground text-base [@media(hover:hover)_and_(pointer:fine)]:text-sm focus:outline-none focus:ring-2 focus:ring-ring/20 ${
                      authError ? "border-red-400 dark:border-red-500/70" : "border-border"
                    }`}
                    autoFocus
                  />
                  {authError && (
                    <p
                      role="alert"
                      className="text-xs font-medium text-red-600 dark:text-red-400 px-1"
                    >
                      {authError}
                    </p>
                  )}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-4 rounded-full text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-5 rounded-full bg-foreground text-background hover:opacity-85 transition-opacity text-xs font-medium cursor-pointer"
                  >
                    Unlock
                  </button>
                </div>
              </form>

              <div className="mt-5 pt-3 border-t border-border flex items-center justify-between text-[11px] text-muted-foreground font-mono">
                <span>Version</span>
                <span>
                  v{APP_VERSION} ({BUILD_DATE})
                </span>
              </div>
            </div>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
});

export default function App() {
  const { route, navigate, goBackOr } = useAppRoute();
  const initialCachedRecipes = useMemo(() => readCachedRecipes(), []);
  const initialCachedMeals = useMemo(() => readCachedMeals(), []);
  const initiallyOffline = typeof navigator !== "undefined" && navigator.onLine === false;
  const isStandalone = useMemo(() => isStandaloneDisplayMode(), []);
  const shouldMountInstallPopup = useMemo(
    () => !isStandalone && !hasResolvedInstallPrompt(),
    [isStandalone]
  );

  const [recipes, setRecipes] = useState<Recipe[]>(() =>
    initialCachedRecipes !== null ? initialCachedRecipes : []
  );
  const [mealPlan, setMealPlan] = useState<MealPlanEntry[]>(() =>
    initialCachedMeals !== null ? initialCachedMeals : []
  );
  const [collections, setCollections] = useState<RecipeCollection[]>(() => {
    try {
      const saved = localStorage.getItem("cookbook_collections");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (c): c is RecipeCollection =>
              Boolean(c) &&
              typeof c === "object" &&
              typeof (c as any).id === "string" &&
              typeof (c as any).name === "string" &&
              Array.isArray((c as any).recipeIds)
          );
        }
      }
    } catch {
      // ignore storage access errors
    }
    return [];
  });
  const [collectionsUsingLocal, setCollectionsUsingLocal] = useState(true);
  const [bookmarkMenu, setBookmarkMenu] = useState<{
    recipe: Recipe;
    anchorEl: HTMLElement | null;
  } | null>(null);
  const [confirmDeleteCollectionId, setConfirmDeleteCollectionId] = useState<string | null>(null);
  const [filters, setFilters] = useState<RecipeFilters>(INITIAL_FILTERS);
  const [sortOrder, setSortOrder] = useState<SortOrder>("newest");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  // Sidebar states (desktop collapse + mobile drawer)
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Loading & Fallback states
  const [loadingRecipes, setLoadingRecipes] = useState(() => initialCachedRecipes === null);
  const [hasSettledLiveRecipes, setHasSettledLiveRecipes] = useState(
    () => !isFirebaseConfigured || initiallyOffline
  );
  const [loadingMeals, setLoadingMeals] = useState(
    () => initialCachedMeals === null && !initiallyOffline
  );
  const [collectionsLoaded, setCollectionsLoaded] = useState(
    () => !isFirebaseConfigured || initiallyOffline
  );
  const [isUsingLocalStorage, setIsUsingLocalStorage] = useState(() => !isFirebaseConfigured);

  // Ephemeral status toast (e.g. offline queued sync, missing recipe)
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const statusToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showStatusToast = useCallback((message: string, durationMs = 4000) => {
    setStatusToast(message);
    if (statusToastTimerRef.current !== null) {
      clearTimeout(statusToastTimerRef.current);
    }
    statusToastTimerRef.current = setTimeout(() => {
      setStatusToast(null);
      statusToastTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (statusToastTimerRef.current !== null) {
        clearTimeout(statusToastTimerRef.current);
      }
    };
  }, []);

  const notifyOfflineSaved = useCallback(() => {
    showStatusToast("Saved offline — will sync when back online");
  }, [showStatusToast]);

  // Theme state
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("cookbook_theme");
      if (saved !== null) return saved === "dark";
      return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      const themeColor = isDarkMode ? "#2B2623" : "#FBF7F0";
      document.documentElement.classList.toggle("dark", isDarkMode);
      localStorage.setItem("cookbook_theme", isDarkMode ? "dark" : "light");
      const metaColorScheme = document.querySelector('meta[name="color-scheme"]');
      if (metaColorScheme) {
        metaColorScheme.setAttribute("content", isDarkMode ? "dark" : "light");
      }
      document.querySelectorAll('meta[name="theme-color"]').forEach((el) => {
        el.setAttribute("content", themeColor);
      });
    } catch {
      // ignore localStorage write errors
    }
  }, [isDarkMode]);

  // Ephemeral preview / draft states
  const [ephemeralPreviewRecipe, setEphemeralPreviewRecipe] = useState<Recipe | null>(null);
  const [draftRecipe, setDraftRecipe] = useState<Recipe | null>(null);
  const [isSavingRecipe, setIsSavingRecipe] = useState(false);
  const [isFormDirty, setIsFormDirty] = useState(false);
  const [isBackfillingSlugs, setIsBackfillingSlugs] = useState(false);
  const [isRegeneratingMeasurements, setIsRegeneratingMeasurements] = useState(false);
  const [regenProgress, setRegenProgress] = useState<string | null>(null);
  const returnTargetRef = useRef<{ scrollY: number; recipeId?: string; returnPath?: string } | null>(
    null
  );
  const deletingRecipeIdRef = useRef<string | null>(null);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [isAdminPanelOpen, setIsAdminPanelOpen] = useState(false);
  const [adminFeedback, setAdminFeedback] = useState<string | null>(null);
  const [isSyncingLocal, setIsSyncingLocal] = useState(false);

  // Derived navigation state from URL route
  const currentTab: "recipes" | "mealPlan" | "addRecipe" =
    route.kind === "planner"
      ? "mealPlan"
      : route.kind === "add" || route.kind === "edit" || route.kind === "builder"
      ? "addRecipe"
      : route.kind === "recipe"
      ? route.backgroundTab
      : "recipes";

  useEffect(() => {
    if (currentTab !== "addRecipe" && isFormDirty) {
      setIsFormDirty(false);
    }
  }, [currentTab, isFormDirty]);

  const confirmDiscardDirtyForm = useCallback(() => {
    if (currentTab !== "addRecipe" || !isFormDirty) return true;
    const confirmed =
      typeof window === "undefined"
        ? true
        : window.confirm("You have unsaved recipe edits. Discard your changes?");
    if (confirmed) {
      setIsFormDirty(false);
    }
    return confirmed;
  }, [currentTab, isFormDirty]);

  const activeCollection = useMemo(() => {
    if (route.kind !== "collection") return null;
    return findCollectionBySlugOrId(collections, route.param);
  }, [route, collections]);

  const activeCollectionId = activeCollection?.id ?? null;

  useEffect(() => {
    setConfirmDeleteCollectionId(null);
  }, [activeCollectionId]);

  const isCollectionNotFound =
    route.kind === "collection" &&
    !activeCollection &&
    collectionsLoaded &&
    !loadingRecipes &&
    hasSettledLiveRecipes;

  // Shared O(N) slug maps (guarantees 100% parity with slugs.ts resolution)
  const recipeSlugMap = useMemo(() => buildRecipeSlugMap(recipes), [recipes]);
  const getSlugForRecipe = useCallback(
    (recipe: Recipe) =>
      (recipe.id ? recipeSlugMap.get(recipe.id) : undefined) ?? getRecipeSlug(recipe, recipes),
    [recipeSlugMap, recipes]
  );

  const collectionSlugMap = useMemo(() => buildCollectionSlugMap(collections), [collections]);
  const getSlugForCollection = useCallback(
    (col: RecipeCollection) =>
      collectionSlugMap.get(col.id) ?? getCollectionSlug(col, collections),
    [collectionSlugMap, collections]
  );

  const recipeRouteMatch = useMemo(() => {
    if (route.kind !== "recipe") return null;
    return findRecipeBySlugOrId(recipes, route.param);
  }, [route, recipes]);

  const rootFallbackMatch = useMemo(() => {
    if (route.kind !== "rootFallback") return null;
    return findRecipeBySlugOrId(recipes, route.param);
  }, [route, recipes]);

  const editRouteMatch = useMemo(() => {
    if (route.kind !== "edit") return null;
    return findRecipeBySlugOrId(recipes, route.param);
  }, [route, recipes]);

  const activeRecipe = ephemeralPreviewRecipe ?? recipeRouteMatch?.recipe ?? null;
  const isDetailOpen = Boolean(ephemeralPreviewRecipe) || Boolean(recipeRouteMatch?.recipe);
  const isCookingModeOpen =
    route.kind === "recipe" && route.cook && Boolean(recipeRouteMatch?.recipe);
  const editingRecipe =
    route.kind === "edit"
      ? editRouteMatch?.recipe ?? null
      : route.kind === "add"
      ? draftRecipe
      : null;

  const [hasOpenedRecipeModal, setHasOpenedRecipeModal] = useState(
    () => route.kind === "recipe" || Boolean(ephemeralPreviewRecipe)
  );
  useEffect(() => {
    if (isDetailOpen && !hasOpenedRecipeModal) {
      setHasOpenedRecipeModal(true);
    }
  }, [isDetailOpen, hasOpenedRecipeModal]);

  const prefetchRecipeModal = useCallback(() => {
    void loadRecipeModal().catch(() => {});
  }, []);

  const isSuppressingNotFoundForDelete = Boolean(
    deletingRecipeIdRef.current &&
      (route.kind === "recipe" || route.kind === "edit") &&
      !recipeRouteMatch
  );

  const isRecipeDeepLinkLoading =
    !isSuppressingNotFoundForDelete &&
    ((route.kind === "recipe" && !recipeRouteMatch && (loadingRecipes || !hasSettledLiveRecipes)) ||
      (route.kind === "rootFallback" &&
        !rootFallbackMatch &&
        (loadingRecipes || !hasSettledLiveRecipes)));

  const isRecipeNotFound =
    !isSuppressingNotFoundForDelete &&
    ((route.kind === "recipe" && !recipeRouteMatch && !loadingRecipes && hasSettledLiveRecipes) ||
      (route.kind === "rootFallback" &&
        !rootFallbackMatch &&
        !loadingRecipes &&
        hasSettledLiveRecipes));

  // Defer SW auto-reloads while actively viewing/cooking/editing a recipe
  const shouldDeferSwReload = isCookingModeOpen || currentTab === "addRecipe" || isDetailOpen;
  const prevDeferSwReloadRef = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    (window as unknown as { __COOKBOOK_DEFER_RELOAD__?: boolean }).__COOKBOOK_DEFER_RELOAD__ =
      shouldDeferSwReload;
    if (prevDeferSwReloadRef.current && !shouldDeferSwReload) {
      window.dispatchEvent(new Event("cookbook:reload-safe"));
    }
    prevDeferSwReloadRef.current = shouldDeferSwReload;
  }, [shouldDeferSwReload]);

  // Redirect single-segment root shorthand (e.g. /Focaccia) -> /recipe/focaccia
  useEffect(() => {
    if (route.kind === "rootFallback" && rootFallbackMatch) {
      const canonicalSlug = getSlugForRecipe(rootFallbackMatch.recipe);
      navigate(buildRecipePath(canonicalSlug), { replace: true });
    }
  }, [route, rootFallbackMatch, getSlugForRecipe, navigate]);

  // Canonicalize matched recipe/edit/collection URLs quietly via replaceState
  useEffect(() => {
    if (typeof window === "undefined") return;
    const currentPath = window.location.pathname.replace(/\/+$/, "") || "/";

    if (route.kind === "recipe" && recipeRouteMatch) {
      const canonical = buildRecipePath(getSlugForRecipe(recipeRouteMatch.recipe), route.cook);
      if (currentPath !== canonical) {
        navigate(canonical, { replace: true, backgroundTab: route.backgroundTab });
      }
    } else if (route.kind === "edit" && editRouteMatch) {
      const canonical = buildEditRecipePath(getSlugForRecipe(editRouteMatch.recipe));
      if (currentPath !== canonical) {
        navigate(canonical, { replace: true });
      }
    } else if (route.kind === "collection" && activeCollection) {
      const canonical = buildCollectionPath(getSlugForCollection(activeCollection));
      if (currentPath !== canonical) {
        navigate(canonical, { replace: true });
      }
    }
  }, [
    route,
    recipeRouteMatch,
    editRouteMatch,
    activeCollection,
    getSlugForRecipe,
    getSlugForCollection,
    navigate,
  ]);

  // Keep browser tab title synced with the active view / recipe
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (activeRecipe) {
      document.title = isCookingModeOpen
        ? `Cooking ${activeRecipe.title} — Cookbook`
        : `${activeRecipe.title} — Cookbook`;
    } else if (route.kind === "planner") {
      document.title = "Meal Planner — Cookbook";
    } else if (route.kind === "builder") {
      document.title = "Recipe Builder — Cookbook";
    } else if (route.kind === "add") {
      document.title = "Add Recipe — Cookbook";
    } else if (route.kind === "edit") {
      document.title = editingRecipe
        ? `Edit ${editingRecipe.title} — Cookbook`
        : "Edit Recipe — Cookbook";
    } else if (activeCollection) {
      document.title = `${activeCollection.name} — Cookbook`;
    } else if (isRecipeNotFound) {
      document.title = "Recipe Not Found — Cookbook";
    } else {
      document.title = "Cookbook";
    }
  }, [activeRecipe, isCookingModeOpen, route.kind, editingRecipe, activeCollection, isRecipeNotFound]);

  // Clear draftRecipe whenever leaving /add
  useEffect(() => {
    if (route.kind !== "add" && draftRecipe) {
      setDraftRecipe(null);
    }
  }, [route.kind, draftRecipe]);

  const handleAddRecipeTabMount = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    });
  }, []);

  const handleRecipesTabMount = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const target = returnTargetRef.current;
    if (!target) return;
    returnTargetRef.current = null;

    requestAnimationFrame(() => {
      window.scrollTo({ top: target.scrollY, behavior: "instant" as ScrollBehavior });
      if (target.recipeId) {
        const cardEl = Array.from(node.querySelectorAll<HTMLElement>("[data-recipe-id]")).find(
          (el) => el.getAttribute("data-recipe-id") === target.recipeId
        );
        if (cardEl) {
          const rect = cardEl.getBoundingClientRect();
          if (rect.top < 72 || rect.bottom > window.innerHeight - 16) {
            cardEl.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
          }
        }
      }
    });
  }, []);

  // Auth State
  const [isAdmin, setIsAdmin] = useState(() => {
    try {
      return localStorage.getItem("cookbook_admin") === "true";
    } catch {
      return false;
    }
  });
  const [authError, setAuthError] = useState<string | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);

  const mobileDrawerRef = useRef<HTMLDivElement>(null);
  const adminModalRef = useRef<HTMLDivElement>(null);
  const loginModalRef = useRef<HTMLDivElement>(null);
  const recipeNotFoundRef = useRef<HTMLDivElement>(null);

  useBodyScrollLock(
    mobileMenuOpen || (isAdminPanelOpen && isAdmin) || isLoginModalOpen || isRecipeNotFound
  );

  useDialogFocusTrap(mobileMenuOpen, mobileDrawerRef, "sidebar-toggle-btn");
  useDialogFocusTrap(isAdminPanelOpen && isAdmin, adminModalRef, "sidebar-toggle-btn");
  useDialogFocusTrap(isLoginModalOpen, loginModalRef, "sidebar-toggle-btn");
  useDialogFocusTrap(isRecipeNotFound, recipeNotFoundRef);

  useEffect(() => {
    if (!mobileMenuOpen || typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(min-width: 768px)");
    if (mq.matches) {
      setMobileMenuOpen(false);
      return;
    }
    const handleChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMobileMenuOpen(false);
    };
    mq.addEventListener("change", handleChange);
    return () => mq.removeEventListener("change", handleChange);
  }, [mobileMenuOpen]);

  useEffect(() => {
    const hasAppOverlay =
      isLoginModalOpen || (isAdminPanelOpen && isAdmin) || mobileMenuOpen || isRecipeNotFound;
    if (!hasAppOverlay || isDetailOpen || bookmarkMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (isLoginModalOpen) {
        setIsLoginModalOpen(false);
        setAuthError(null);
      } else if (isAdminPanelOpen && isAdmin) {
        setIsAdminPanelOpen(false);
        setAdminFeedback(null);
      } else if (mobileMenuOpen) {
        setMobileMenuOpen(false);
      } else if (isRecipeNotFound) {
        navigate("/", { replace: true });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isLoginModalOpen,
    isAdminPanelOpen,
    isAdmin,
    mobileMenuOpen,
    isRecipeNotFound,
    isDetailOpen,
    bookmarkMenu,
    navigate,
  ]);

  useEffect(() => {
    (window as any).__COOKBOOK_VERSION__ = APP_VERSION;
    (window as any).__COOKBOOK_BUILD_DATE__ = BUILD_DATE;
    (window as any).__COOKBOOK_BUILD_ID__ = BUILD_ID;
    console.log(
      `%c[Cookbook]%c Version v${APP_VERSION} (${BUILD_DATE}) [${BUILD_ID}]`,
      "background: #0a0a0a; color: #5fd543; padding: 2px 6px; border-radius: 4px; font-weight: bold;",
      "color: inherit; font-weight: 500;"
    );
  }, []);

  const handleLogin = useCallback(() => {
    setAuthError(null);
    setIsLoginModalOpen(true);
  }, []);

  const handleCloseLoginModal = useCallback(() => {
    setIsLoginModalOpen(false);
    setAuthError(null);
  }, []);

  const handleClearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const submitPasscode = useCallback((candidate: string) => {
    if (candidate.toLowerCase() === "yes chef") {
      try {
        localStorage.setItem("cookbook_admin", "true");
      } catch {
        // ignore storage errors
      }
      setIsAdmin(true);
      setDbError(null);
      setIsLoginModalOpen(false);
      setAuthError(null);
    } else {
      setAuthError("Incorrect passcode.");
    }
  }, []);

  const handleLogout = useCallback(() => {
    try {
      localStorage.removeItem("cookbook_admin");
    } catch {
      // ignore storage errors
    }
    setIsAdmin(false);
    setIsAdminPanelOpen(false);
    if (
      route.kind === "planner" ||
      route.kind === "builder" ||
      route.kind === "add" ||
      route.kind === "edit"
    ) {
      navigate("/", { replace: true });
    }
  }, [route.kind, navigate]);

  const handleLogoClick = useCallback(() => {
    if (!confirmDiscardDirtyForm()) return;
    setEphemeralPreviewRecipe(null);
    setDraftRecipe(null);
    setFilters(INITIAL_FILTERS);
    setShowMoreFilters(false);
    setMobileMenuOpen(false);
    navigate("/");
    scrollToTopSmooth();
  }, [confirmDiscardDirtyForm, navigate]);

  const handleExportRecipes = useCallback(() => {
    try {
      const json = JSON.stringify(recipes, null, 2);
      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);
      const downloadAnchor = document.createElement("a");
      downloadAnchor.setAttribute("href", blobUrl);
      downloadAnchor.setAttribute(
        "download",
        `cookbook-backup-${formatLocalDateKey(new Date())}.json`
      );
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
      setAdminFeedback("Backup exported successfully!");
    } catch (err) {
      setAdminFeedback("Export failed: " + String(err));
    }
  }, [recipes]);

  const handleImportRecipes = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (event) => {
        let imported: unknown;
        try {
          imported = JSON.parse(event.target?.result as string);
        } catch {
          setAdminFeedback("Error parsing backup JSON file.");
          return;
        }

        if (!Array.isArray(imported)) {
          setAdminFeedback("Invalid JSON format: expected an array of recipes.");
          return;
        }

        try {
          const { enrichRecipeMeasurements } = await import("./lib/ingredientMeasurements");
          let addedCount = 0;
          let skippedInvalid = 0;
          const currentTitles = new Set(recipes.map((r) => r.title.trim().toLowerCase()));
          const runningSlugItems = recipes.map((r) => ({
            id: r.id,
            slug: r.slug,
            previousSlugs: r.previousSlugs,
            title: r.title,
          }));
          const newlyAddedLocal: Recipe[] = [];
          const cloudBatchItems: Array<Omit<Recipe, "id">> = [];

          for (const rawItem of imported) {
            const validated = validateImportedRecipe(rawItem);
            if (!validated) {
              skippedInvalid += 1;
              continue;
            }
            if (currentTitles.has(validated.title.toLowerCase())) {
              continue;
            }
            const cleanItem = enrichRecipeMeasurements(validated).recipe;
            const slug =
              typeof cleanItem.slug === "string" && cleanItem.slug.trim()
                ? generateUniqueSlug(cleanItem.slug, runningSlugItems)
                : generateUniqueSlug(cleanItem.title, runningSlugItems);
            const createdAt = cleanItem.createdAt || new Date().toISOString();

            if (isUsingLocalStorage) {
              const localId = `local-import-${Date.now()}-${addedCount}`;
              newlyAddedLocal.push({
                ...cleanItem,
                id: localId,
                slug,
                createdAt,
              });
              runningSlugItems.push({
                id: localId,
                slug,
                previousSlugs: cleanItem.previousSlugs,
                title: cleanItem.title,
              });
            } else {
              cloudBatchItems.push({
                ...cleanItem,
                slug,
                createdAt,
              });
              runningSlugItems.push({
                id: undefined,
                slug,
                previousSlugs: cleanItem.previousSlugs,
                title: cleanItem.title,
              });
            }

            currentTitles.add(cleanItem.title.toLowerCase());
            addedCount += 1;
          }

          if (!isUsingLocalStorage && cloudBatchItems.length > 0) {
            const [db, { collection, doc, writeBatch }] = await Promise.all([
              getFirestoreDb(),
              loadFirestoreModule(),
            ]);
            const CHUNK_SIZE = 450;
            for (let i = 0; i < cloudBatchItems.length; i += CHUNK_SIZE) {
              const chunk = cloudBatchItems.slice(i, i + CHUNK_SIZE);
              const batch = writeBatch(db);
              for (const payload of chunk) {
                const newRef = doc(collection(db, "recipes"));
                batch.set(newRef, payload);
              }
              await commitFirestoreWrite(batch.commit(), notifyOfflineSaved);
            }
          }

          if (isUsingLocalStorage && newlyAddedLocal.length > 0) {
            const updated = [...newlyAddedLocal, ...recipes];
            setRecipes(updated);
            safeLocalStorageSet("zest_recipes", JSON.stringify(updated), setDbError);
          }

          const skippedSuffix =
            skippedInvalid > 0 ? ` (${skippedInvalid} invalid entr${skippedInvalid === 1 ? "y" : "ies"} skipped)` : "";
          setAdminFeedback(
            isUsingLocalStorage
              ? `Imported ${addedCount} recipes into local storage!${skippedSuffix}`
              : `Imported ${addedCount} recipes successfully into database!${skippedSuffix}`
          );
        } catch (err: any) {
          console.error("Error importing recipes:", err);
          setAdminFeedback(`Import failed: ${err?.message || "Could not save imported recipes."}`);
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    },
    [recipes, isUsingLocalStorage, notifyOfflineSaved]
  );

  const handleSyncLocalStorage = useCallback(async () => {
    setIsSyncingLocal(true);
    try {
      const stored = localStorage.getItem("zest_recipes");
      if (!stored) {
        setAdminFeedback("No local recipes cache found. Cloud is currently up to date!");
        return;
      }
      const localList = JSON.parse(stored) as Recipe[];
      if (!Array.isArray(localList)) {
        setAdminFeedback("Local recipes cache is empty.");
        return;
      }
      const cloudTitles = new Set(recipes.map((r) => r.title.trim().toLowerCase()));
      const cloudIds = new Set(recipes.map((r) => r.id));
      const missing = localList.filter(
        (lr) =>
          lr && lr.title && !cloudIds.has(lr.id) && !cloudTitles.has(lr.title.trim().toLowerCase())
      );
      if (missing.length === 0) {
        setAdminFeedback("All recipes in local cache are already synced to Firestore!");
      } else {
        const [{ enrichRecipeMeasurements }, db, { collection, doc, writeBatch }] =
          await Promise.all([
            import("./lib/ingredientMeasurements"),
            getFirestoreDb(),
            loadFirestoreModule(),
          ]);
        const runningSlugItems = recipes.map((r) => ({
          id: r.id,
          slug: r.slug,
          previousSlugs: r.previousSlugs,
          title: r.title,
        }));
        const CHUNK_SIZE = 450;
        for (let i = 0; i < missing.length; i += CHUNK_SIZE) {
          const chunk = missing.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const item of chunk) {
            const { id: _id, ...rawItem } = item;
            const cleanItem = Array.isArray(rawItem.ingredients)
              ? enrichRecipeMeasurements(rawItem as Recipe).recipe
              : rawItem;
            const slug = generateUniqueSlug(cleanItem.title, runningSlugItems);
            const newRef = doc(collection(db, "recipes"));
            batch.set(newRef, {
              ...cleanItem,
              slug,
              createdAt: cleanItem.createdAt || new Date().toISOString(),
            });
            runningSlugItems.push({
              id: newRef.id,
              slug,
              previousSlugs: undefined,
              title: cleanItem.title,
            });
          }
          await commitFirestoreWrite(batch.commit(), notifyOfflineSaved);
        }
        setAdminFeedback(`Recovered and uploaded ${missing.length} local recipe(s) to Firestore!`);
      }
    } catch (err) {
      setAdminFeedback("Sync error: " + String(err));
    } finally {
      setIsSyncingLocal(false);
    }
  }, [recipes, notifyOfflineSaved]);

  const handleBackfillSlugs = useCallback(async () => {
    if (isUsingLocalStorage) {
      setAdminFeedback("Connect to Firestore first to backfill permanent URL slugs.");
      return;
    }
    setIsBackfillingSlugs(true);
    try {
      const missing = recipes.filter(
        (r): r is Recipe & { id: string } => Boolean(r.id) && (!r.slug || !r.slug.trim())
      );
      if (missing.length === 0) {
        setAdminFeedback("All recipes already have permanent URL slugs!");
        return;
      }

      const [db, { doc, writeBatch }] = await Promise.all([
        getFirestoreDb(),
        loadFirestoreModule(),
      ]);

      const runningSlugItems = recipes.map((r) => ({
        id: r.id,
        slug: r.slug,
        previousSlugs: r.previousSlugs,
        title: r.title,
      }));

      const CHUNK_SIZE = 450;
      let updatedCount = 0;

      for (let i = 0; i < missing.length; i += CHUNK_SIZE) {
        const chunk = missing.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const recipe of chunk) {
          const slug = generateUniqueSlug(recipe.title, runningSlugItems, recipe.id);
          batch.update(doc(db, "recipes", recipe.id), { slug });
          const existingEntry = runningSlugItems.find((x) => x.id === recipe.id);
          if (existingEntry) {
            existingEntry.slug = slug;
          } else {
            runningSlugItems.push({
              id: recipe.id,
              slug,
              previousSlugs: recipe.previousSlugs,
              title: recipe.title,
            });
          }
          updatedCount += 1;
        }
        await commitFirestoreWrite(batch.commit(), notifyOfflineSaved);
      }

      setAdminFeedback(`Saved permanent URL slugs for ${updatedCount} recipe(s)!`);
    } catch (err) {
      setAdminFeedback("Slug backfill error: " + String(err));
    } finally {
      setIsBackfillingSlugs(false);
    }
  }, [isUsingLocalStorage, recipes, notifyOfflineSaved]);

  const handleRegenerateMeasurements = useCallback(async () => {
    if (recipes.length === 0) {
      setAdminFeedback("No recipes found to regenerate.");
      return;
    }
    setIsRegeneratingMeasurements(true);
    setRegenProgress(`0 / ${recipes.length}`);
    try {
      const { enrichRecipeMeasurementsWithAI } = await import(
        "./lib/ingredientMeasurementsClient"
      );
      const enrichedRecipes: Recipe[] = [];
      let gramsDefaultCount = 0;
      let cupsDefaultCount = 0;

      for (let i = 0; i < recipes.length; i++) {
        const current = recipes[i];
        setRegenProgress(`${i + 1} / ${recipes.length}`);
        const enriched = await enrichRecipeMeasurementsWithAI(current, {
          forceRecompute: true,
          timeoutMs: 4_000,
        });
        enrichedRecipes.push(enriched);
        if (enriched.defaultUnitSystem === "grams") gramsDefaultCount += 1;
        else cupsDefaultCount += 1;
      }

      if (isUsingLocalStorage) {
        setRecipes(enrichedRecipes);
        safeLocalStorageSet("zest_recipes", JSON.stringify(enrichedRecipes), setDbError);
        setAdminFeedback(
          `Regenerated Cups & Gram units for ${enrichedRecipes.length} local recipe(s) (${gramsDefaultCount} default to Grams, ${cupsDefaultCount} default to Cups).`
        );
        return;
      }

      const [db, { doc, writeBatch }] = await Promise.all([
        getFirestoreDb(),
        loadFirestoreModule(),
      ]);

      const CHUNK_SIZE = 450;
      let updatedCount = 0;
      const withIds = enrichedRecipes.filter((r): r is Recipe & { id: string } => Boolean(r.id));

      for (let i = 0; i < withIds.length; i += CHUNK_SIZE) {
        const chunk = withIds.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const recipe of chunk) {
          batch.update(doc(db, "recipes", recipe.id), {
            ingredients: recipe.ingredients,
            defaultUnitSystem: recipe.defaultUnitSystem ?? "volume",
          });
          updatedCount += 1;
        }
        await commitFirestoreWrite(batch.commit(), notifyOfflineSaved);
      }

      setAdminFeedback(
        `Regenerated Cups & Gram units for ${updatedCount} recipe(s) (${gramsDefaultCount} default to Grams, ${cupsDefaultCount} default to Cups).`
      );
    } catch (err) {
      setAdminFeedback("Measurement regeneration error: " + String(err));
    } finally {
      setIsRegeneratingMeasurements(false);
      setRegenProgress(null);
    }
  }, [recipes, isUsingLocalStorage, notifyOfflineSaved]);

  const loadRecipesFromLocalStorage = useCallback(() => {
    setIsUsingLocalStorage(true);
    const cached = readCachedRecipes();
    if (cached && cached.length > 0) {
      setRecipes(cached);
      setLoadingRecipes(false);
      setHasSettledLiveRecipes(true);
    } else {
      loadStarterRecipes()
        .then((starters) => {
          setRecipes((prev) => (prev.length > 0 ? prev : starters));
        })
        .catch(() => {})
        .finally(() => {
          setLoadingRecipes(false);
          setHasSettledLiveRecipes(true);
        });
    }
  }, []);

  const loadMealsFromLocalStorage = useCallback(() => {
    const cached = readCachedMeals();
    setMealPlan(cached ?? []);
    setLoadingMeals(false);
  }, []);

  // Lazy Firestore subscriptions for public recipes & collections (keeps 659 kB Firebase off initial paint)
  useEffect(() => {
    if (!isFirebaseConfigured) {
      loadRecipesFromLocalStorage();
      setCollectionsLoaded(true);
      return;
    }

    let cancelled = false;
    let unsubscribeRecipes = () => {};
    let unsubscribeCollections = () => {};
    let cancelIdleCacheWrite: () => void = () => {};
    let recipesSnapshotReceived = false;

    const fallbackTimer = setTimeout(() => {
      if (cancelled) return;
      if (!recipesSnapshotReceived) {
        const cached = readCachedRecipes();
        if (cached && cached.length > 0) {
          setRecipes((prev) => (prev.length > 0 ? prev : cached));
          setLoadingRecipes(false);
          setHasSettledLiveRecipes(true);
        } else {
          loadStarterRecipes()
            .then((starters) => {
              if (!cancelled) {
                setRecipes((prev) => (prev.length > 0 ? prev : starters));
              }
            })
            .catch(() => {})
            .finally(() => {
              if (!cancelled) {
                setLoadingRecipes(false);
                setHasSettledLiveRecipes(true);
              }
            });
        }
      }
      setCollectionsLoaded(true);
    }, 4500);

    (async () => {
      try {
        const [db, { collection, onSnapshot, orderBy, query }] = await Promise.all([
          getFirestoreDb(),
          loadFirestoreModule(),
        ]);
        if (cancelled) return;

        const qRecipes = query(collection(db, "recipes"), orderBy("createdAt", "desc"));
        unsubscribeRecipes = onSnapshot(
          qRecipes,
          (snapshot) => {
            if (cancelled) return;
            if (snapshot.metadata.fromCache && snapshot.empty) {
              if (typeof navigator !== "undefined" && navigator.onLine === false) {
                recipesSnapshotReceived = true;
                loadRecipesFromLocalStorage();
              }
              return;
            }
            recipesSnapshotReceived = true;
            const list: Recipe[] = [];
            snapshot.forEach((docSnap) => {
              list.push({ id: docSnap.id, ...docSnap.data() } as Recipe);
            });

            setRecipes(list);
            setLoadingRecipes(false);
            setHasSettledLiveRecipes(true);
            setIsUsingLocalStorage(false);
            setDbError(null);

            cancelIdleCacheWrite();
            cancelIdleCacheWrite = scheduleIdleTask(() => {
              persistLightweightRecipesCache(list);
            });
          },
          (error: any) => {
            if (cancelled) return;
            recipesSnapshotReceived = true;
            if (error?.code === "permission-denied") {
              setDbError(
                "Database is secure but Rules are blocking access. Please update your Firestore Security Rules."
              );
            } else {
              console.warn("Firestore recipes listener failed, using local storage:", error);
            }
            loadRecipesFromLocalStorage();
          }
        );

        try {
          const qCollections = query(collection(db, "collections"), orderBy("createdAt", "desc"));
          unsubscribeCollections = onSnapshot(
            qCollections,
            (snapshot) => {
              if (cancelled) return;
              if (snapshot.metadata.fromCache && snapshot.empty) {
                return;
              }
              const list: RecipeCollection[] = [];
              snapshot.forEach((docSnap) => {
                const data = docSnap.data() as any;
                list.push({
                  id: docSnap.id,
                  slug: typeof data.slug === "string" ? data.slug : undefined,
                  name: data.name || "Untitled",
                  recipeIds: Array.isArray(data.recipeIds) ? data.recipeIds : [],
                  createdAt: data.createdAt || new Date().toISOString(),
                });
              });
              setCollections(list);
              setCollectionsUsingLocal(false);
              setCollectionsLoaded(true);
            },
            () => {
              if (cancelled) return;
              setCollectionsUsingLocal(true);
              setCollectionsLoaded(true);
            }
          );
        } catch {
          if (!cancelled) {
            setCollectionsUsingLocal(true);
            setCollectionsLoaded(true);
          }
        }
      } catch (err) {
        if (cancelled) return;
        recipesSnapshotReceived = true;
        console.error("Firebase connections failed, defaulting to local storage.", err);
        loadRecipesFromLocalStorage();
        setCollectionsLoaded(true);
      }
    })();

    return () => {
      cancelled = true;
      clearTimeout(fallbackTimer);
      cancelIdleCacheWrite();
      unsubscribeRecipes();
      unsubscribeCollections();
    };
  }, [loadRecipesFromLocalStorage]);

  // Gate admin-only mealPlan Firestore subscription on isAdmin (saves reads & memory for non-admin cooks)
  useEffect(() => {
    if (!isAdmin) {
      setLoadingMeals(false);
      return;
    }

    if (!isFirebaseConfigured || isUsingLocalStorage) {
      loadMealsFromLocalStorage();
      return;
    }

    let cancelled = false;
    let unsubscribeMealPlan = () => {};
    let mealsSnapshotReceived = false;

    const fallbackTimer = setTimeout(() => {
      if (!cancelled && !mealsSnapshotReceived) {
        setLoadingMeals(false);
      }
    }, 4500);

    (async () => {
      try {
        const [db, { collection, onSnapshot, orderBy, query }] = await Promise.all([
          getFirestoreDb(),
          loadFirestoreModule(),
        ]);
        if (cancelled) return;

        const qMeals = query(collection(db, "mealPlan"), orderBy("date", "asc"));
        unsubscribeMealPlan = onSnapshot(
          qMeals,
          (snapshot) => {
            if (cancelled) return;
            if (snapshot.metadata.fromCache && snapshot.empty) {
              if (typeof navigator !== "undefined" && navigator.onLine === false) {
                mealsSnapshotReceived = true;
                setLoadingMeals(false);
              }
              return;
            }
            mealsSnapshotReceived = true;
            const list: MealPlanEntry[] = [];
            snapshot.forEach((docSnap) => {
              list.push({ id: docSnap.id, ...docSnap.data() } as MealPlanEntry);
            });
            setMealPlan(list);
            setLoadingMeals(false);
          },
          (error: any) => {
            if (cancelled) return;
            mealsSnapshotReceived = true;
            if (error?.code === "permission-denied") {
              setDbError(
                "Database is secure but Rules are blocking access. Please update your Firestore Security Rules."
              );
            } else {
              console.warn("Firestore mealPlan listener failed, using local storage:", error);
            }
            loadMealsFromLocalStorage();
          }
        );
      } catch (err) {
        if (cancelled) return;
        mealsSnapshotReceived = true;
        console.warn("Meal plan subscription failed, using local storage:", err);
        loadMealsFromLocalStorage();
      }
    })();

    return () => {
      cancelled = true;
      clearTimeout(fallbackTimer);
      unsubscribeMealPlan();
    };
  }, [isAdmin, isUsingLocalStorage, loadMealsFromLocalStorage]);

  const handleSaveRecipe = async (
    recipeData: Omit<Recipe, "id" | "createdAt">
  ): Promise<{ id?: string; slug: string }> => {
    let savedId: string | undefined = editingRecipe?.id;
    const { enrichRecipeMeasurementsWithAI } = await import(
      "./lib/ingredientMeasurementsClient"
    );
    const enrichedRecipeData = await enrichRecipeMeasurementsWithAI(recipeData, {
      previousIngredients: editingRecipe?.id ? editingRecipe.ingredients : undefined,
    });
    const resolvedSlug =
      editingRecipe && editingRecipe.id
        ? editingRecipe.slug?.trim().toLowerCase() ||
          generateUniqueSlug(enrichedRecipeData.title, recipes, editingRecipe.id)
        : generateUniqueSlug(enrichedRecipeData.title, recipes);
    const dataWithSlug: Omit<Recipe, "id" | "createdAt"> = {
      ...enrichedRecipeData,
      slug: resolvedSlug,
    };

    if (isUsingLocalStorage) {
      let updatedRecipes = [...recipes];
      if (editingRecipe && editingRecipe.id) {
        updatedRecipes = recipes.map((r) =>
          r.id === editingRecipe.id
            ? { ...dataWithSlug, id: editingRecipe.id, createdAt: editingRecipe.createdAt }
            : r
        );
      } else {
        const newId = `local-${Date.now()}`;
        savedId = newId;
        const newRecipe: Recipe = {
          ...dataWithSlug,
          id: newId,
          createdAt: new Date().toISOString(),
        };
        updatedRecipes.unshift(newRecipe);
      }
      setRecipes(updatedRecipes);
      safeLocalStorageSet("zest_recipes", JSON.stringify(updatedRecipes), setDbError);
    } else {
      const [db, { collection, doc, setDoc, updateDoc }] = await Promise.all([
        getFirestoreDb(),
        loadFirestoreModule(),
      ]);
      if (editingRecipe && editingRecipe.id) {
        const docRef = doc(db, "recipes", editingRecipe.id);
        await commitFirestoreWrite(updateDoc(docRef, { ...dataWithSlug }), notifyOfflineSaved);
      } else {
        // Pre-generate doc ID so offline saves resolve immediately with the real ID
        const newDocRef = doc(collection(db, "recipes"));
        savedId = newDocRef.id;
        await commitFirestoreWrite(
          setDoc(newDocRef, {
            ...dataWithSlug,
            createdAt: new Date().toISOString(),
          }),
          notifyOfflineSaved
        );
      }
    }
    setDraftRecipe(null);
    return { id: savedId, slug: resolvedSlug };
  };

  const recipesRef = useRef(recipes);
  recipesRef.current = recipes;
  const mealPlanRef = useRef(mealPlan);
  mealPlanRef.current = mealPlan;
  const collectionsRef = useRef(collections);
  collectionsRef.current = collections;
  const routeRef = useRef(route);
  routeRef.current = route;
  const recipeRouteMatchRef = useRef(recipeRouteMatch);
  recipeRouteMatchRef.current = recipeRouteMatch;
  const editRouteMatchRef = useRef(editRouteMatch);
  editRouteMatchRef.current = editRouteMatch;

  const handleDeleteRecipe = useCallback(
    async (id: string) => {
      deletingRecipeIdRef.current = id;
      const currentRoute = routeRef.current;
      const isViewingDeleted =
        (currentRoute.kind === "recipe" && recipeRouteMatchRef.current?.recipe.id === id) ||
        (currentRoute.kind === "edit" && editRouteMatchRef.current?.recipe.id === id);

      try {
        if (isUsingLocalStorage) {
          const updated = recipesRef.current.filter((r) => r.id !== id);
          setRecipes(updated);
          safeLocalStorageSet("zest_recipes", JSON.stringify(updated), setDbError);
          const updatedMeals = mealPlanRef.current.filter((m) => m.recipeId !== id);
          setMealPlan(updatedMeals);
          safeLocalStorageSet("zest_meals", JSON.stringify(updatedMeals), setDbError);
        } else {
          const [db, { deleteDoc, doc }] = await Promise.all([
            getFirestoreDb(),
            loadFirestoreModule(),
          ]);
          await commitFirestoreWrite(deleteDoc(doc(db, "recipes", id)), notifyOfflineSaved);

          const linkedMeals = mealPlanRef.current.filter((m) => m.recipeId === id && m.id);
          if (linkedMeals.length > 0) {
            await Promise.allSettled(
              linkedMeals.map((meal) =>
                commitFirestoreWrite(deleteDoc(doc(db, "mealPlan", meal.id!)), notifyOfflineSaved)
              )
            );
          }
        }

        // Navigate only after delete succeeds (or is committed to offline IndexedDB queue)
        if (isViewingDeleted) {
          const target =
            currentRoute.kind === "recipe" && currentRoute.backgroundTab === "mealPlan"
              ? "/planner"
              : "/";
          navigate(target, { replace: true });
        }

        // Prune deleted recipe ID from any collections referencing it
        const currentCols = collectionsRef.current;
        const affectedCollections = currentCols.filter((c) => c.recipeIds.includes(id));
        if (affectedCollections.length > 0) {
          if (collectionsUsingLocal || isUsingLocalStorage) {
            const nextCollections = currentCols.map((c) =>
              c.recipeIds.includes(id)
                ? { ...c, recipeIds: c.recipeIds.filter((rid) => rid !== id) }
                : c
            );
            setCollections(nextCollections);
            safeLocalStorageSet(
              "cookbook_collections",
              JSON.stringify(nextCollections),
              setDbError
            );
          } else {
            const [db, { doc, updateDoc }] = await Promise.all([
              getFirestoreDb(),
              loadFirestoreModule(),
            ]);
            await Promise.allSettled(
              affectedCollections.map((col) =>
                commitFirestoreWrite(
                  updateDoc(doc(db, "collections", col.id), {
                    recipeIds: col.recipeIds.filter((rid) => rid !== id),
                  }),
                  notifyOfflineSaved
                )
              )
            );
          }
        }
      } catch (err) {
        setDbError("Could not delete recipe. Please check your connection and try again.");
        throw err;
      } finally {
        deletingRecipeIdRef.current = null;
      }
    },
    [isUsingLocalStorage, collectionsUsingLocal, navigate, notifyOfflineSaved]
  );

  const handleAddToCalendar = useCallback(
    async (entryData: Omit<MealPlanEntry, "id">) => {
      if (isUsingLocalStorage) {
        const newEntry: MealPlanEntry = {
          ...entryData,
          id: `meal-${Date.now()}`,
        };
        const updated = [...mealPlanRef.current, newEntry];
        setMealPlan(updated);
        safeLocalStorageSet("zest_meals", JSON.stringify(updated), setDbError);
      } else {
        const [db, { collection, doc, setDoc }] = await Promise.all([
          getFirestoreDb(),
          loadFirestoreModule(),
        ]);
        const newRef = doc(collection(db, "mealPlan"));
        await commitFirestoreWrite(setDoc(newRef, entryData), notifyOfflineSaved);
      }
    },
    [isUsingLocalStorage, notifyOfflineSaved]
  );

  const handleRemoveMeal = useCallback(
    async (id: string) => {
      if (isUsingLocalStorage) {
        const updated = mealPlanRef.current.filter((m) => m.id !== id);
        setMealPlan(updated);
        safeLocalStorageSet("zest_meals", JSON.stringify(updated), setDbError);
      } else {
        const [db, { deleteDoc, doc }] = await Promise.all([
          getFirestoreDb(),
          loadFirestoreModule(),
        ]);
        await commitFirestoreWrite(deleteDoc(doc(db, "mealPlan", id)), notifyOfflineSaved);
      }
    },
    [isUsingLocalStorage, notifyOfflineSaved]
  );

  const handleEditTrigger = useCallback(
    (recipe: Recipe) => {
      const currentRoute = routeRef.current;
      let returnPath = "/";
      if (currentRoute.kind === "recipe" && recipe.id) {
        returnPath = buildRecipePath(getSlugForRecipe(recipe));
      } else if (currentRoute.kind === "collection" && activeCollection) {
        returnPath = buildCollectionPath(getSlugForCollection(activeCollection));
      } else if (currentTab === "mealPlan") {
        returnPath = "/planner";
      }

      returnTargetRef.current = {
        scrollY: currentTab === "recipes" ? window.scrollY : 0,
        recipeId: recipe.id,
        returnPath,
      };
      setEphemeralPreviewRecipe(null);
      if (recipe.id) {
        const slug = getSlugForRecipe(recipe);
        navigate(buildEditRecipePath(slug), { replace: currentRoute.kind === "recipe" });
      } else {
        setDraftRecipe(recipe);
        navigate("/add", { replace: currentRoute.kind === "recipe" });
      }
    },
    [currentTab, activeCollection, getSlugForRecipe, getSlugForCollection, navigate]
  );

  const handleViewRecipeFromCalendar = useCallback(
    (recipeId: string) => {
      const found = recipes.find((r) => r.id === recipeId);
      if (found) {
        navigate(buildRecipePath(getSlugForRecipe(found)), { backgroundTab: "mealPlan" });
      } else {
        showStatusToast("That recipe is no longer in your cookbook.");
      }
    },
    [recipes, getSlugForRecipe, navigate, showStatusToast]
  );

  const handleViewRecipe = useCallback(
    (recipe: Recipe) => {
      setEphemeralPreviewRecipe(null);
      navigate(buildRecipePath(getSlugForRecipe(recipe)), {
        backgroundTab: currentTab === "mealPlan" ? "mealPlan" : "recipes",
      });
    },
    [getSlugForRecipe, navigate, currentTab]
  );

  const handleBookmarkRecipe = useCallback(
    (recipe: Recipe, anchorEl?: HTMLElement | null) => {
      setBookmarkMenu((prev) => {
        if (
          prev?.recipe.id &&
          prev.recipe.id === recipe.id &&
          prev.anchorEl === (anchorEl ?? null)
        ) {
          return null;
        }
        return { recipe, anchorEl: anchorEl ?? null };
      });
    },
    []
  );

  const persistCollectionsLocal = useCallback((next: RecipeCollection[]) => {
    setCollections(next);
    safeLocalStorageSet("cookbook_collections", JSON.stringify(next), setDbError);
  }, []);

  const handleCreateCollection = useCallback(
    async (name: string, initialRecipeId?: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const slug = generateUniqueSlug(trimmed, collectionsRef.current);
      const payload = {
        name: trimmed,
        slug,
        recipeIds: initialRecipeId ? [initialRecipeId] : [],
        createdAt: new Date().toISOString(),
      };

      if (!collectionsUsingLocal && !isUsingLocalStorage) {
        try {
          const [db, { collection, doc, setDoc }] = await Promise.all([
            getFirestoreDb(),
            loadFirestoreModule(),
          ]);
          const newRef = doc(collection(db, "collections"));
          await commitFirestoreWrite(setDoc(newRef, payload), notifyOfflineSaved);
          return;
        } catch {
          setCollectionsUsingLocal(true);
        }
      }

      const newCol: RecipeCollection = {
        id: `col-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ...payload,
      };
      persistCollectionsLocal([newCol, ...collectionsRef.current]);
    },
    [collectionsUsingLocal, isUsingLocalStorage, notifyOfflineSaved, persistCollectionsLocal]
  );

  const handleToggleRecipeInCollection = useCallback(
    async (collectionId: string, recipeId: string) => {
      const currentCols = collectionsRef.current;
      const target = currentCols.find((c) => c.id === collectionId);
      if (!target) return;

      const exists = target.recipeIds.includes(recipeId);
      const nextIds = exists
        ? target.recipeIds.filter((id) => id !== recipeId)
        : [...target.recipeIds, recipeId];

      if (!collectionsUsingLocal && !isUsingLocalStorage && !collectionId.startsWith("col-")) {
        try {
          const [db, { doc, updateDoc }] = await Promise.all([
            getFirestoreDb(),
            loadFirestoreModule(),
          ]);
          await commitFirestoreWrite(
            updateDoc(doc(db, "collections", collectionId), { recipeIds: nextIds }),
            notifyOfflineSaved
          );
          return;
        } catch {
          setCollectionsUsingLocal(true);
        }
      }

      const next = currentCols.map((c) =>
        c.id === collectionId ? { ...c, recipeIds: nextIds } : c
      );
      persistCollectionsLocal(next);
    },
    [collectionsUsingLocal, isUsingLocalStorage, notifyOfflineSaved, persistCollectionsLocal]
  );

  const handleDeleteCollection = useCallback(
    async (collectionId: string) => {
      setConfirmDeleteCollectionId(null);
      if (activeCollectionId === collectionId) {
        navigate("/", { replace: true });
      }

      if (!collectionsUsingLocal && !isUsingLocalStorage && !collectionId.startsWith("col-")) {
        try {
          const [db, { deleteDoc, doc }] = await Promise.all([
            getFirestoreDb(),
            loadFirestoreModule(),
          ]);
          await commitFirestoreWrite(
            deleteDoc(doc(db, "collections", collectionId)),
            notifyOfflineSaved
          );
          return;
        } catch {
          setCollectionsUsingLocal(true);
        }
      }

      persistCollectionsLocal(collectionsRef.current.filter((c) => c.id !== collectionId));
    },
    [
      activeCollectionId,
      collectionsUsingLocal,
      isUsingLocalStorage,
      navigate,
      notifyOfflineSaved,
      persistCollectionsLocal,
    ]
  );

  // O(1) recipe ID membership lookup for sidebar collection counts
  const recipeIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const r of recipes) {
      if (r.id) set.add(r.id);
    }
    return set;
  }, [recipes]);

  const bookmarkedRecipeIds = useMemo(() => {
    const set = new Set<string>();
    collections.forEach((c) => c.recipeIds.forEach((id) => set.add(id)));
    return set;
  }, [collections]);

  const existingRecipeUrls = useMemo(
    () =>
      recipes
        .map((r) => r.sourceUrl)
        .filter((u): u is string => typeof u === "string" && u.trim().length > 0),
    [recipes]
  );

  const existingRecipeTitles = useMemo(
    () => recipes.map((r) => r.title).filter((t): t is string => Boolean(t && t.trim())),
    [recipes]
  );

  // Lazily built weighted search index (0ms work on initial load when searchQuery is empty)
  const searchIndexCacheRef = useRef<{
    recipes: Recipe[];
    index: Map<Recipe, WeightedRecipeSearchEntry>;
  } | null>(null);
  const deferredSearchQuery = useDeferredValue(filters.searchQuery);
  const hasSearchQuery = Boolean(deferredSearchQuery.trim());

  // Filtered & Sorted Recipes
  const filteredRecipes = useMemo(() => {
    const activeIds = activeCollection ? new Set(activeCollection.recipeIds) : null;
    const relevanceScores = hasSearchQuery ? new Map<Recipe, number>() : null;

    let searchIndex: Map<Recipe, WeightedRecipeSearchEntry> | null = null;
    if (hasSearchQuery) {
      if (searchIndexCacheRef.current?.recipes === recipes) {
        searchIndex = searchIndexCacheRef.current.index;
      } else {
        searchIndex = buildWeightedRecipeSearchIndex(recipes);
        searchIndexCacheRef.current = { recipes, index: searchIndex };
      }
    }

    const list = recipes.filter((recipe) => {
      if (activeIds && (!recipe.id || !activeIds.has(recipe.id))) {
        return false;
      }

      let matchesSearch = true;
      if (hasSearchQuery && searchIndex) {
        const entry = searchIndex.get(recipe);
        const score = entry ? scoreRecipeSearchMatch(entry, deferredSearchQuery) : 0;
        matchesSearch = score > 0;
        if (matchesSearch && relevanceScores) {
          relevanceScores.set(recipe, score);
        }
      }
      const matchesCuisine = filters.cuisine === "All" || recipe.cuisine === filters.cuisine;
      const matchesMealType = filters.mealType === "All" || recipe.mealType === filters.mealType;
      const matchesTime = (recipe.cookingTime || 0) <= filters.maxCookingTime;

      return matchesSearch && matchesCuisine && matchesMealType && matchesTime;
    });

    if (sortOrder === "quickest") {
      return [...list].sort((a, b) => (a.cookingTime || 999) - (b.cookingTime || 999));
    }
    if (sortOrder === "az") {
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    if (relevanceScores) {
      return [...list].sort(
        (a, b) => (relevanceScores.get(b) ?? 0) - (relevanceScores.get(a) ?? 0)
      );
    }
    if (isUsingLocalStorage) {
      return [...list].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    }
    return list;
  }, [
    recipes,
    hasSearchQuery,
    deferredSearchQuery,
    filters.cuisine,
    filters.mealType,
    filters.maxCookingTime,
    sortOrder,
    activeCollection,
    isUsingLocalStorage,
  ]);

  // Reset progressive render window only when filters, sort, or collection change
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [
    deferredSearchQuery,
    filters.cuisine,
    filters.mealType,
    filters.maxCookingTime,
    sortOrder,
    activeCollectionId,
  ]);

  // Ensure return-from-edit scroll restoration finds recipes beyond the initial page
  useEffect(() => {
    if (currentTab !== "recipes") return;
    const targetId = returnTargetRef.current?.recipeId;
    if (!targetId) return;
    const idx = filteredRecipes.findIndex((r) => r.id === targetId);
    if (idx >= visibleCount) {
      setVisibleCount(idx + 12);
    }
  }, [currentTab, filteredRecipes, visibleCount]);

  // Auto-append more recipes as user approaches bottom of the rendered batch
  useEffect(() => {
    if (currentTab !== "recipes") return;
    if (visibleCount >= filteredRecipes.length) return;
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((prev) => Math.min(filteredRecipes.length, prev + PAGE_SIZE));
        }
      },
      { rootMargin: "400px 0px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [currentTab, visibleCount, filteredRecipes.length]);

  const visibleRecipes = useMemo(
    () => filteredRecipes.slice(0, visibleCount),
    [filteredRecipes, visibleCount]
  );

  // Dynamic Sidebar Cuisine Counts
  const sidebarStats = useMemo(() => {
    const cuisineCounts = new Map<string, number>();
    recipes.forEach((r) => {
      if (r.cuisine) cuisineCounts.set(r.cuisine, (cuisineCounts.get(r.cuisine) || 0) + 1);
    });
    const topCuisines = Array.from(cuisineCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
    return { topCuisines };
  }, [recipes]);

  const hasActiveFilters =
    filters.searchQuery.trim() !== "" ||
    filters.cuisine !== "All" ||
    filters.mealType !== "All" ||
    filters.maxCookingTime < 9999;

  const hasMoreFilterSelection = filters.cuisine !== "All" || filters.maxCookingTime < 9999;

  const cycleSortOrder = () => {
    setSortOrder((prev) =>
      prev === "newest" ? "quickest" : prev === "quickest" ? "az" : "newest"
    );
  };

  const pageTitle =
    currentTab === "recipes"
      ? activeCollection
        ? activeCollection.name
        : "Recipes"
      : currentTab === "mealPlan"
      ? "Meal Planner"
      : editingRecipe
      ? "Edit Recipe"
      : "Add Recipe";

  const handleToggleSidebarCuisine = useCallback(
    (cuisineName: string) => {
      if (!confirmDiscardDirtyForm()) return;
      setFilters((prev) => ({
        ...INITIAL_FILTERS,
        cuisine: prev.cuisine === cuisineName ? "All" : cuisineName,
      }));
      setMobileMenuOpen(false);
      navigate("/");
      scrollToTopSmooth();
    },
    [confirmDiscardDirtyForm, navigate]
  );

  const handleNavigateAllRecipes = useCallback(() => {
    if (!confirmDiscardDirtyForm()) return;
    setFilters(INITIAL_FILTERS);
    setDraftRecipe(null);
    setMobileMenuOpen(false);
    navigate("/");
    scrollToTopSmooth();
  }, [confirmDiscardDirtyForm, navigate]);

  const handleNavigateMealPlan = useCallback(() => {
    if (!confirmDiscardDirtyForm()) return;
    setMobileMenuOpen(false);
    navigate("/planner");
  }, [confirmDiscardDirtyForm, navigate]);

  const handleNavigateAddRecipe = useCallback(() => {
    if (currentTab === "recipes") {
      returnTargetRef.current = { scrollY: window.scrollY };
    }
    setDraftRecipe(null);
    setMobileMenuOpen(false);
    navigate("/add");
  }, [currentTab, navigate]);

  const handleSelectSidebarCollection = useCallback(
    (col: RecipeCollection, active: boolean) => {
      if (!confirmDiscardDirtyForm()) return;
      setFilters(INITIAL_FILTERS);
      setMobileMenuOpen(false);
      navigate(active ? "/" : buildCollectionPath(getSlugForCollection(col)));
      scrollToTopSmooth();
    },
    [confirmDiscardDirtyForm, getSlugForCollection, navigate]
  );

  const handleCloseMobileMenu = useCallback(() => {
    setMobileMenuOpen(false);
  }, []);

  const handleOpenAdmin = useCallback(() => {
    setIsAdminPanelOpen(true);
  }, []);

  const handleCloseAdmin = useCallback(() => {
    setIsAdminPanelOpen(false);
    setAdminFeedback(null);
  }, []);

  const handleToggleDarkMode = useCallback(() => {
    setIsDarkMode((prev) => !prev);
  }, []);

  const handleCancelAddOrEdit = useCallback(() => {
    if (!confirmDiscardDirtyForm()) return;
    const returnPath = returnTargetRef.current?.returnPath;
    setDraftRecipe(null);
    if (route.kind === "edit" && returnPath && returnPath !== "/") {
      returnTargetRef.current = null;
      navigate(returnPath, { replace: true });
    } else {
      navigate("/", { replace: route.kind === "edit" });
    }
  }, [confirmDiscardDirtyForm, route.kind, navigate]);

  const handleCookingModeChange = useCallback(
    (open: boolean) => {
      if (!activeRecipe) return;
      const slug = getSlugForRecipe(activeRecipe);
      const currentRoute = routeRef.current;
      const bgTab = currentRoute.kind === "recipe" ? currentRoute.backgroundTab : "recipes";
      if (open) {
        navigate(buildRecipePath(slug, true), { backgroundTab: bgTab });
      } else {
        goBackOr(buildRecipePath(slug, false));
      }
    },
    [activeRecipe, getSlugForRecipe, navigate, goBackOr]
  );

  const handleCloseRecipeModal = useCallback(() => {
    if (ephemeralPreviewRecipe) {
      setEphemeralPreviewRecipe(null);
      return;
    }
    const currentRoute = routeRef.current;
    const fallback =
      currentRoute.kind === "recipe" && currentRoute.backgroundTab === "mealPlan" ? "/planner" : "/";
    goBackOr(fallback);
  }, [ephemeralPreviewRecipe, goBackOr]);

  const isAnyOverlayOpen =
    isDetailOpen ||
    isCookingModeOpen ||
    mobileMenuOpen ||
    (isAdminPanelOpen && isAdmin) ||
    isLoginModalOpen ||
    isRecipeNotFound ||
    isRecipeDeepLinkLoading ||
    Boolean(bookmarkMenu) ||
    currentTab === "addRecipe";

  const sidebarElement = (
    <SidebarContent
      currentTab={currentTab}
      activeCollectionId={activeCollectionId}
      activeCuisine={filters.cuisine}
      recipesCount={recipes.length}
      mealPlanCount={mealPlan.length}
      collections={collections}
      recipeIdSet={recipeIdSet}
      topCuisines={sidebarStats.topCuisines}
      isAdmin={isAdmin}
      isDarkMode={isDarkMode}
      isStandalone={isStandalone}
      getSlugForCollection={getSlugForCollection}
      onLogoClick={handleLogoClick}
      onOpenAdmin={handleOpenAdmin}
      onOpenLogin={handleLogin}
      onCloseMobileMenu={handleCloseMobileMenu}
      onNavigateAllRecipes={handleNavigateAllRecipes}
      onNavigateMealPlan={handleNavigateMealPlan}
      onNavigateAddRecipe={handleNavigateAddRecipe}
      onSelectCollection={handleSelectSidebarCollection}
      onCreateCollection={handleCreateCollection}
      onToggleCuisine={handleToggleSidebarCuisine}
      onToggleDarkMode={handleToggleDarkMode}
    />
  );

  const activeRecipePath =
    activeRecipe && activeRecipe.id ? buildRecipePath(getSlugForRecipe(activeRecipe)) : undefined;
  const activeShareUrl =
    activeRecipePath && typeof window !== "undefined"
      ? `${window.location.origin}${activeRecipePath}`
      : undefined;

  return (
    <LazyMotion features={loadMotionFeatures}>
      <MotionConfig reducedMotion="user">
        <div className="min-h-svh w-full flex bg-background text-foreground font-sans transition-colors duration-200">
          {/* Desktop Collapsible Sidebar (Cook Well App Shell) */}
          <aside
            className={`hidden md:block shrink-0 self-start border-r border-sidebar-border transition-[width] duration-200 ease-out overflow-hidden sticky top-0 h-dvh ${
              sidebarOpen ? "w-64" : "w-0 border-r-0"
            } ${isDetailOpen ? "print:hidden" : ""}`}
          >
            <div className="w-64 h-full">{sidebarElement}</div>
          </aside>

          {/* Mobile Slide-Over Sidebar Drawer */}
          <AnimatePresence>
            {mobileMenuOpen && (
              <div className="fixed inset-0 z-50 md:hidden flex print:hidden">
                <m.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={handleCloseMobileMenu}
                  className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
                />
                <m.div
                  ref={mobileDrawerRef}
                  tabIndex={-1}
                  role="dialog"
                  aria-modal="true"
                  aria-label="Navigation menu"
                  initial={{ x: "-100%" }}
                  animate={{ x: 0 }}
                  exit={{ x: "-100%" }}
                  transition={{ type: "spring", damping: 30, stiffness: 320 }}
                  className="relative w-72 max-w-[85vw] h-full shadow-2xl z-10 border-r border-sidebar-border bg-sidebar pt-safe outline-none"
                >
                  {sidebarElement}
                </m.div>
              </div>
            )}
          </AnimatePresence>

          {/* Main Content Inset Column */}
          <div
            className={`flex-1 flex flex-col min-w-0 bg-background ${
              isDetailOpen ? "print:hidden" : ""
            }`}
          >
            {/* Alert Banners */}
            {dbError && (
              <div
                role="alert"
                className="w-full bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 px-4 py-2 text-xs text-center font-medium border-b border-amber-200 dark:border-amber-900/50 flex items-center justify-between"
              >
                <span className="flex-1 text-center">{dbError}</span>
                <button
                  type="button"
                  onClick={() => setDbError(null)}
                  className="min-w-9 min-h-9 flex items-center justify-center hover:opacity-75 cursor-pointer"
                  aria-label="Dismiss database notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {authError && !isLoginModalOpen && (
              <div
                role="alert"
                className="w-full bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 px-4 py-2 text-xs text-center font-medium border-b border-red-200 dark:border-red-900/50 flex items-center justify-between"
              >
                <span className="flex-1 text-center">{authError}</span>
                <button
                  type="button"
                  onClick={() => setAuthError(null)}
                  className="min-w-9 min-h-9 flex items-center justify-center hover:opacity-75 cursor-pointer"
                  aria-label="Dismiss authentication notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Cook Well Sticky Top Page Bar */}
            <header className="sticky top-0 z-20 flex min-h-16 shrink-0 items-center gap-2.5 sm:gap-3 border-b border-border/70 bg-background/90 pt-safe px-safe-4 md:px-safe-6 backdrop-blur-md">
              {/* Sidebar Trigger (hidden on mobile during Add/Edit Recipe in favor of Back button) */}
              <button
                id="sidebar-toggle-btn"
                type="button"
                onClick={() => {
                  if (window.innerWidth < 768) {
                    setMobileMenuOpen(true);
                  } else {
                    setSidebarOpen((v) => !v);
                  }
                }}
                className={`${
                  currentTab === "addRecipe" ? "hidden md:inline-flex" : "inline-flex"
                } min-w-11 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-w-0 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors cursor-pointer -ml-1.5 [@media(hover:hover)_and_(pointer:fine)]:-ml-1 shrink-0`}
                aria-label="Toggle Sidebar"
                aria-expanded={mobileMenuOpen || sidebarOpen}
                title={sidebarOpen ? "Collapse sidebar" : "Open sidebar"}
              >
                <PanelLeft className="w-4 h-4" />
              </button>

              {/* Back to Recipes Trigger (Add / Edit Recipe) */}
              {currentTab === "addRecipe" && (
                <button
                  type="button"
                  onClick={handleCancelAddOrEdit}
                  className="inline-flex min-w-11 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-w-0 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:size-9 items-center justify-center rounded-full border border-border text-foreground hover:bg-secondary transition-colors cursor-pointer -ml-1 md:ml-0 shrink-0"
                  aria-label="Back to recipes"
                  title="Back to recipes"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}

              {/* Page Title */}
              <h1 className="font-serif truncate text-2xl sm:text-[28px] font-semibold tracking-[-0.01em] text-foreground leading-none">
                {pageTitle}
              </h1>

              <span className="flex-1" aria-hidden="true" />

              {/* Right Action Controls */}
              <div className="flex items-center gap-2 shrink-0">
                {currentTab === "recipes" && (
                  <>
                    {/* Desktop / Tablet Inline Search Pill */}
                    <div className="relative hidden sm:block w-44 lg:w-72">
                      <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        aria-label="Search recipes and ingredients"
                        placeholder="Search recipes, ingredients..."
                        value={filters.searchQuery}
                        onChange={(e) =>
                          setFilters((prev) => ({ ...prev, searchQuery: e.target.value }))
                        }
                        className="w-full h-11 [@media(hover:hover)_and_(pointer:fine)]:h-9 pl-9 pr-9 rounded-full bg-secondary text-base [@media(hover:hover)_and_(pointer:fine)]:text-sm text-foreground placeholder:text-muted-foreground border border-transparent focus:border-border focus:bg-background focus:outline-none transition-colors"
                      />
                      {filters.searchQuery && (
                        <button
                          type="button"
                          onClick={() => setFilters((prev) => ({ ...prev, searchQuery: "" }))}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer p-1.5"
                          aria-label="Clear search"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Grid / List View Switcher (Tablet & Desktop) */}
                    <div
                      role="group"
                      aria-label="Layout view"
                      className="hidden sm:inline-flex items-center rounded-full border border-border bg-secondary/60 p-0.5"
                    >
                      <button
                        type="button"
                        aria-pressed={viewMode === "grid"}
                        onClick={() => setViewMode("grid")}
                        className={`min-w-11 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-w-0 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:w-7 [@media(hover:hover)_and_(pointer:fine)]:h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                          viewMode === "grid"
                            ? "bg-background text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                        title="Editorial Grid View"
                        aria-label="Grid view"
                      >
                        <LayoutGrid className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-pressed={viewMode === "list"}
                        onClick={() => setViewMode("list")}
                        className={`min-w-11 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-w-0 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:w-7 [@media(hover:hover)_and_(pointer:fine)]:h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                          viewMode === "list"
                            ? "bg-background text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                        title="Compact List View"
                        aria-label="List view"
                      >
                        <List className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </>
                )}

                {/* Cancel button when adding a new recipe */}
                {isAdmin && currentTab === "addRecipe" && !editingRecipe && (
                  <button
                    type="button"
                    onClick={handleCancelAddOrEdit}
                    className="min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-3.5 sm:px-4 rounded-full border border-border text-xs sm:text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                )}

                {/* Mobile Theme Toggle */}
                {!(isAdmin && currentTab === "addRecipe" && editingRecipe) && (
                  <button
                    type="button"
                    onClick={handleToggleDarkMode}
                    className="md:hidden inline-flex min-w-11 min-h-11 items-center justify-center rounded-full border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                    aria-label={isDarkMode ? "Switch to light mode" : "Switch to dark mode"}
                  >
                    {isDarkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  </button>
                )}

                {/* Top Header Cancel / Save Changes (Edit Recipe Mode) */}
                {isAdmin && currentTab === "addRecipe" && editingRecipe && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCancelAddOrEdit}
                      className="min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-3.5 sm:px-4 rounded-full border border-border text-xs sm:text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      id="submit-form-btn-top"
                      type="submit"
                      form="recipe-edit-form"
                      disabled={isSavingRecipe}
                      className="inline-flex items-center justify-center gap-1.5 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-3.5 sm:px-5 rounded-full bg-foreground text-background hover:opacity-85 text-xs sm:text-sm font-medium transition-opacity disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      {isSavingRecipe ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin" />
                          <span>Saving...</span>
                        </>
                      ) : (
                        <>
                          <Check
                            className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-primary"
                            strokeWidth={2.5}
                          />
                          <span className="hidden sm:inline">Save Changes</span>
                          <span className="sm:hidden">Save</span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                {/* Primary Pill CTA (Cook Well style) */}
                {isAdmin && currentTab !== "addRecipe" && (
                  <button
                    type="button"
                    onClick={handleNavigateAddRecipe}
                    aria-label="Add recipe"
                    className="inline-flex items-center justify-center gap-1.5 min-h-11 min-w-11 sm:min-w-0 sm:w-auto sm:px-4 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 rounded-full bg-foreground text-background hover:opacity-85 text-xs sm:text-sm font-medium transition-opacity cursor-pointer"
                  >
                    <Plus className="w-4 h-4 text-primary" strokeWidth={2.5} />
                    <span className="hidden sm:inline">Add Recipe</span>
                  </button>
                )}
              </div>
            </header>

            {/* Main Scrollable Content Area */}
            <main
              className={`flex-1 w-full max-w-7xl mx-auto px-safe-4 md:px-safe-6 pt-5 md:pb-[max(3rem,env(safe-area-inset-bottom,0px))] ${
                isAdmin
                  ? "pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))]"
                  : "pb-[max(3rem,env(safe-area-inset-bottom,0px))]"
              }`}
            >
              <AnimatePresence mode="wait">
                {currentTab === "recipes" ? (
                  <m.div
                    key="tab-recipes"
                    ref={handleRecipesTabMount}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                    className="space-y-6"
                  >
                    {/* Mobile Search Input + Mobile Grid/List Switcher */}
                    <div className="sm:hidden flex items-center gap-2">
                      <div className="relative flex-1 min-w-0">
                        <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          aria-label="Search recipes and ingredients"
                          placeholder="Search recipes, ingredients..."
                          value={filters.searchQuery}
                          onChange={(e) =>
                            setFilters((prev) => ({ ...prev, searchQuery: e.target.value }))
                          }
                          className="w-full h-11 pl-10 pr-10 rounded-full bg-secondary text-base text-foreground placeholder:text-muted-foreground border border-transparent focus:border-border focus:bg-background focus:outline-none"
                        />
                        {filters.searchQuery && (
                          <button
                            type="button"
                            onClick={() => setFilters((prev) => ({ ...prev, searchQuery: "" }))}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                            aria-label="Clear search"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div
                        role="group"
                        aria-label="Layout view"
                        className="inline-flex items-center rounded-full border border-border bg-secondary/60 p-0.5 shrink-0"
                      >
                        <button
                          type="button"
                          aria-pressed={viewMode === "grid"}
                          onClick={() => setViewMode("grid")}
                          className={`min-w-11 min-h-11 w-11 h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                            viewMode === "grid"
                              ? "bg-background text-foreground shadow-xs"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                          aria-label="Grid view"
                        >
                          <LayoutGrid className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          aria-pressed={viewMode === "list"}
                          onClick={() => setViewMode("list")}
                          className={`min-w-11 min-h-11 w-11 h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                            viewMode === "list"
                              ? "bg-background text-foreground shadow-xs"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                          aria-label="List view"
                        >
                          <List className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Cook Well Filter Pills Rail */}
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap">
                        {/* Sort Pill */}
                        <button
                          type="button"
                          onClick={cycleSortOrder}
                          aria-label={`Sort recipes (currently ${
                            sortOrder === "newest"
                              ? hasSearchQuery
                                ? "Relevance"
                                : "Newest"
                              : sortOrder === "quickest"
                              ? "Quickest"
                              : "A to Z"
                          })`}
                          className="inline-flex items-center gap-1.5 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-3.5 rounded-full border border-border bg-card hover:bg-secondary text-xs font-medium text-foreground shrink-0 transition-colors cursor-pointer"
                          title="Change sort order"
                        >
                          <ArrowUpDown className="w-3 h-3 text-muted-foreground" />
                          <span>
                            {sortOrder === "newest"
                              ? hasSearchQuery
                                ? "Relevance"
                                : "Newest"
                              : sortOrder === "quickest"
                              ? "Quickest"
                              : "A–Z"}
                          </span>
                        </button>

                        {/* Meal Type Quick Pills with Category Colors */}
                        {MEAL_TYPE_CHIPS.map((type) => {
                          const selected = filters.mealType === type;
                          return (
                            <button
                              key={type}
                              type="button"
                              aria-pressed={selected}
                              onClick={() =>
                                setFilters((prev) => ({
                                  ...prev,
                                  mealType: prev.mealType === type ? "All" : type,
                                }))
                              }
                              className={`min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-3.5 rounded-full text-xs font-semibold shrink-0 transition-colors cursor-pointer ${getMealTypeButtonColor(
                                type,
                                selected
                              )}`}
                            >
                              {type}
                            </button>
                          );
                        })}

                        {/* More Filters (Time & Cuisines) Pill */}
                        <button
                          type="button"
                          aria-expanded={showMoreFilters}
                          onClick={() => setShowMoreFilters((v) => !v)}
                          className={`inline-flex items-center gap-1.5 min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-3.5 rounded-full border text-xs font-medium shrink-0 transition-colors cursor-pointer ${
                            showMoreFilters || hasMoreFilterSelection
                              ? "border-foreground bg-foreground text-background"
                              : "border-border bg-card text-foreground hover:bg-secondary"
                          }`}
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          <span>
                            {filters.cuisine !== "All" && filters.maxCookingTime < 9999
                              ? `${filters.cuisine} · ≤${filters.maxCookingTime}m`
                              : filters.cuisine !== "All"
                              ? filters.cuisine
                              : filters.maxCookingTime < 9999
                              ? `≤ ${filters.maxCookingTime}m`
                              : "More filters"}
                          </span>
                        </button>

                        {hasActiveFilters && (
                          <button
                            type="button"
                            onClick={() => setFilters(INITIAL_FILTERS)}
                            className="min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-3 rounded-full text-xs font-medium text-muted-foreground hover:text-foreground shrink-0 cursor-pointer underline underline-offset-2"
                          >
                            Clear all
                          </button>
                        )}
                      </div>

                      {/* Expandable Cook-Time & Cuisine Filter Row (CSS grid transition — zero height:auto layout thrash) */}
                      <div
                        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                          showMoreFilters
                            ? "grid-rows-[1fr] opacity-100"
                            : "grid-rows-[0fr] opacity-0 pointer-events-none"
                        }`}
                        aria-hidden={!showMoreFilters}
                      >
                        <div className="overflow-hidden">
                          {showMoreFilters && (
                            <div className="pt-2.5 pb-1 space-y-2.5 border-t border-border/60">
                              {/* Cook Time Pills */}
                              <div
                                className="flex flex-wrap items-center gap-1.5"
                                role="group"
                                aria-label="Filter by maximum cook time"
                              >
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground mr-1">
                                  <Clock className="w-3 h-3" />
                                  <span>Time:</span>
                                </span>
                                {MAX_COOKING_TIME_OPTIONS.map((opt) => {
                                  const selected = filters.maxCookingTime === opt.value;
                                  return (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      aria-pressed={selected}
                                      onClick={() =>
                                        setFilters((prev) => ({
                                          ...prev,
                                          maxCookingTime:
                                            prev.maxCookingTime === opt.value ? 9999 : opt.value,
                                        }))
                                      }
                                      className={`min-h-9 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-7 px-3 rounded-full text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                                        selected
                                          ? "bg-foreground text-background"
                                          : "bg-secondary/80 text-muted-foreground hover:text-foreground"
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>

                              {/* Cuisine Pills */}
                              <div
                                className="flex flex-wrap gap-1.5"
                                role="group"
                                aria-label="Filter by cuisine"
                              >
                                {CUISINES.map((c) => {
                                  const selected = filters.cuisine === c;
                                  return (
                                    <button
                                      key={c}
                                      type="button"
                                      aria-pressed={selected}
                                      onClick={() =>
                                        setFilters((prev) => ({ ...prev, cuisine: c }))
                                      }
                                      className={`min-h-9 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-7 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                                        selected
                                          ? "bg-foreground text-background"
                                          : "bg-secondary/80 text-muted-foreground hover:text-foreground"
                                      }`}
                                    >
                                      {c === "All" ? "All Cuisines" : c}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Active Collection Banner */}
                    {activeCollection && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-secondary/50 px-4 py-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Bookmark className="w-4 h-4 fill-primary text-primary-dark shrink-0" />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-foreground truncate">
                              {activeCollection.name}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {filteredRecipes.length} bookmarked{" "}
                              {filteredRecipes.length === 1 ? "recipe" : "recipes"}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => navigate("/")}
                            className="min-h-10 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-3.5 rounded-full border border-border bg-background hover:bg-secondary text-xs font-medium text-foreground transition-colors cursor-pointer"
                          >
                            All Recipes
                          </button>
                          {confirmDeleteCollectionId === activeCollection.id ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCollectionId(null)}
                                className="min-h-10 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-3 rounded-full border border-border bg-background text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCollection(activeCollection.id)}
                                className="min-h-10 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-3 rounded-full border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Confirm delete</span>
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCollectionId(activeCollection.id)}
                              className="min-h-10 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-3 rounded-full border border-border bg-background hover:text-red-500 text-xs font-medium text-muted-foreground transition-colors flex items-center gap-1.5 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Recipe Grid / List Stage */}
                    {loadingRecipes ? (
                      /* Cook Well 4:5 Portrait Skeleton Loader */
                      <div className="grid grid-cols-2 gap-x-5 gap-y-9 sm:grid-cols-3 lg:grid-cols-4">
                        {Array.from({ length: 8 }).map((_, idx) => (
                          <div key={idx} className="space-y-2.5">
                            <div className="aspect-[4/5] rounded-xl bg-muted animate-pulse" />
                            <div className="space-y-1.5 px-0.5">
                              <div className="h-4 w-3/4 rounded-md bg-muted animate-pulse" />
                              <div className="h-3 w-1/2 rounded-md bg-muted animate-pulse" />
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : isCollectionNotFound ? (
                      <div className="py-20 text-center space-y-3 border border-dashed border-border rounded-2xl">
                        <p className="text-base font-medium text-foreground">Collection not found</p>
                        <p className="text-sm text-muted-foreground max-w-xs mx-auto">
                          This collection link may have been removed or mistyped.
                        </p>
                        <div className="pt-2 flex justify-center">
                          <button
                            type="button"
                            onClick={() => navigate("/", { replace: true })}
                            className="h-10 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 cursor-pointer"
                          >
                            Browse All Recipes
                          </button>
                        </div>
                      </div>
                    ) : filteredRecipes.length === 0 ? (
                      <div className="py-20 text-center space-y-3 border border-dashed border-border rounded-2xl">
                        <p className="text-base font-medium text-foreground">
                          {activeCollection
                            ? `No recipes in "${activeCollection.name}" yet`
                            : "No recipes found"}
                        </p>
                        <p className="text-sm text-muted-foreground max-w-xs mx-auto">
                          {activeCollection
                            ? "Tap the bookmark icon on any recipe card to save it into this collection."
                            : hasActiveFilters
                            ? "Try clearing your search or switching filter pills."
                            : "Start building your personal home cooking library."}
                        </p>
                        <div className="pt-2 flex flex-wrap justify-center gap-2">
                          {activeCollection && (
                            <button
                              type="button"
                              onClick={() => navigate("/")}
                              className="h-10 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 cursor-pointer"
                            >
                              Browse All Recipes
                            </button>
                          )}
                          {isAdmin && deferredSearchQuery.trim() && (
                            <button
                              type="button"
                              onClick={() => {
                                setDraftRecipe(null);
                                navigate(buildDiscoverSearchPath(deferredSearchQuery));
                              }}
                              className="h-10 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Sparkles className="w-3.5 h-3.5 text-primary" />
                              <span>
                                Search Discover for &ldquo;{deferredSearchQuery.trim()}&rdquo;
                              </span>
                            </button>
                          )}
                          {hasActiveFilters && (
                            <button
                              type="button"
                              onClick={() => setFilters(INITIAL_FILTERS)}
                              className="h-10 px-4 rounded-full border border-border text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
                            >
                              Clear filters
                            </button>
                          )}
                          {isAdmin && !activeCollection && !deferredSearchQuery.trim() && (
                            <button
                              type="button"
                              onClick={() => {
                                setDraftRecipe(null);
                                navigate("/add");
                              }}
                              className="h-10 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 cursor-pointer"
                            >
                              Add Recipe
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-6">
                        <div
                          className={
                            viewMode === "grid"
                              ? "grid grid-cols-2 gap-x-5 gap-y-9 sm:grid-cols-3 lg:grid-cols-4"
                              : "grid grid-cols-1 md:grid-cols-2 gap-2.5"
                          }
                        >
                          {visibleRecipes.map((recipe, idx) => {
                            const slug = getSlugForRecipe(recipe);
                            const isBelowFold = viewMode === "grid" ? idx >= 8 : idx >= 6;
                            const deferClass = isBelowFold
                              ? viewMode === "grid"
                                ? "recipe-card-deferred p-1 -m-1"
                                : "recipe-list-deferred p-1 -m-1"
                              : "";
                            const imagePriority = idx < 2 ? "lcp" : idx < 4 ? "eager" : "lazy";
                            return (
                              <div
                                key={recipe.id || slug}
                                data-recipe-id={recipe.id}
                                className={`h-full ${deferClass}`}
                                onMouseEnter={prefetchRecipeModal}
                                onFocus={prefetchRecipeModal}
                                onTouchStart={prefetchRecipeModal}
                              >
                                <RecipeCard
                                  recipe={recipe}
                                  href={buildRecipePath(slug)}
                                  viewMode={viewMode}
                                  imagePriority={imagePriority}
                                  isBookmarked={!!recipe.id && bookmarkedRecipeIds.has(recipe.id)}
                                  isBookmarkMenuOpen={
                                    !!recipe.id && bookmarkMenu?.recipe.id === recipe.id
                                  }
                                  onBookmark={handleBookmarkRecipe}
                                  onView={handleViewRecipe}
                                />
                              </div>
                            );
                          })}
                        </div>

                        {visibleCount < filteredRecipes.length && (
                          <div ref={loadMoreSentinelRef} className="pt-2 flex justify-center">
                            <button
                              type="button"
                              onClick={() =>
                                setVisibleCount((prev) =>
                                  Math.min(filteredRecipes.length, prev + PAGE_SIZE)
                                )
                              }
                              className="min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-5 rounded-full border border-border bg-card hover:bg-secondary text-xs font-medium text-foreground transition-colors cursor-pointer"
                            >
                              Show more ({filteredRecipes.length - visibleCount} remaining)
                            </button>
                          </div>
                        )}

                        <p className="text-center text-xs text-muted-foreground pt-2 tabular-nums">
                          {activeCollection
                            ? `Showing ${visibleRecipes.length} of ${filteredRecipes.length} saved in ${activeCollection.name}`
                            : visibleRecipes.length < filteredRecipes.length
                            ? `Showing ${visibleRecipes.length} of ${filteredRecipes.length} recipes`
                            : `Showing ${filteredRecipes.length} of ${recipes.length} recipes`}
                        </p>

                        {isAdmin && deferredSearchQuery.trim().length >= 2 && (
                          <div className="flex justify-center">
                            <button
                              type="button"
                              onClick={() => {
                                setDraftRecipe(null);
                                navigate(buildDiscoverSearchPath(deferredSearchQuery));
                              }}
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer underline underline-offset-4 decoration-border hover:decoration-foreground"
                            >
                              <span>
                                Looking for something new? Search Discover for &ldquo;
                                {deferredSearchQuery.trim()}&rdquo;
                              </span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </m.div>
                ) : currentTab === "addRecipe" && isAdmin ? (
                  <m.div
                    key="tab-addRecipe"
                    ref={handleAddRecipeTabMount}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                  >
                    {route.kind === "edit" &&
                    !editingRecipe &&
                    (loadingRecipes || !hasSettledLiveRecipes) ? (
                      <div className="py-16 flex justify-center">
                        <div className="w-5 h-5 border-2 border-border border-t-foreground rounded-full animate-spin" />
                      </div>
                    ) : route.kind === "edit" &&
                      !editingRecipe &&
                      !loadingRecipes &&
                      hasSettledLiveRecipes ? (
                      <div className="py-20 text-center space-y-3 border border-dashed border-border rounded-2xl">
                        <p className="font-serif text-2xl font-semibold text-foreground">
                          Recipe not found
                        </p>
                        <p className="text-sm text-muted-foreground max-w-xs mx-auto">
                          The recipe you tried to edit could not be found in your archive.
                        </p>
                        <div className="pt-2">
                          <button
                            type="button"
                            onClick={() => navigate("/", { replace: true })}
                            className="h-10 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 cursor-pointer"
                          >
                            Back to All Recipes
                          </button>
                        </div>
                      </div>
                    ) : (
                      <ViewErrorBoundary fallbackLabel="Recipe Editor">
                        <Suspense
                          fallback={
                            <div className="py-16 flex justify-center">
                              <div className="w-5 h-5 border-2 border-border border-t-foreground rounded-full animate-spin" />
                            </div>
                          }
                        >
                          <RecipeFormModal
                            onClose={handleCancelAddOrEdit}
                            onSave={async (recipe) => {
                              const wasEditing = Boolean(editingRecipe?.id);
                              const editedId = editingRecipe?.id;
                              const savedReturnPath = returnTargetRef.current?.returnPath;
                              const { id: savedId, slug: savedSlug } =
                                await handleSaveRecipe(recipe);

                              setIsFormDirty(false);
                              setDraftRecipe(null);
                              if (
                                wasEditing &&
                                savedReturnPath &&
                                savedReturnPath.startsWith("/recipe/")
                              ) {
                                returnTargetRef.current = null;
                                navigate(buildRecipePath(savedSlug), { replace: true });
                              } else if (wasEditing && savedReturnPath && savedReturnPath !== "/") {
                                returnTargetRef.current = null;
                                navigate(savedReturnPath, { replace: true });
                              } else if (wasEditing) {
                                returnTargetRef.current = {
                                  scrollY: returnTargetRef.current?.scrollY ?? 0,
                                  recipeId: savedId || editedId,
                                };
                                navigate("/", { replace: true });
                              } else {
                                returnTargetRef.current = {
                                  scrollY: 0,
                                  recipeId: savedId,
                                };
                                navigate("/", { replace: true });
                              }
                            }}
                            onBackgroundSave={async (recipe) => {
                              await handleSaveRecipe(recipe);
                            }}
                            editingRecipe={editingRecipe}
                            formId="recipe-edit-form"
                            onSavingChange={setIsSavingRecipe}
                            onDirtyChange={setIsFormDirty}
                            initialTab={route.kind === "builder" ? "builder" : "search"}
                            initialSearchQuery={route.kind === "add" ? route.initialQuery : undefined}
                            onConsumeInitialSearchQuery={() => navigate("/add", { replace: true })}
                            existingRecipeUrls={existingRecipeUrls}
                            existingRecipeTitles={existingRecipeTitles}
                          />
                        </Suspense>
                      </ViewErrorBoundary>
                    )}
                  </m.div>
                ) : currentTab === "mealPlan" && isAdmin ? (
                  <m.div
                    key="tab-mealPlan"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                  >
                    {loadingMeals ? (
                      <div className="py-16 flex justify-center">
                        <div className="w-5 h-5 border-2 border-border border-t-foreground rounded-full animate-spin" />
                      </div>
                    ) : (
                      <ViewErrorBoundary fallbackLabel="Meal Planner">
                        <Suspense
                          fallback={
                            <div className="py-16 flex justify-center">
                              <div className="w-5 h-5 border-2 border-border border-t-foreground rounded-full animate-spin" />
                            </div>
                          }
                        >
                          <MealPlanner
                            mealPlan={mealPlan}
                            recipes={recipes}
                            onRemoveMeal={handleRemoveMeal}
                            onViewRecipe={handleViewRecipeFromCalendar}
                            onAddMeal={handleAddToCalendar}
                          />
                        </Suspense>
                      </ViewErrorBoundary>
                    )}
                  </m.div>
                ) : (
                  <m.div
                    key="tab-admin-gate"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                    className="py-20 text-center space-y-3 border border-dashed border-border rounded-2xl"
                  >
                    <div className="mx-auto w-11 h-11 rounded-full bg-secondary flex items-center justify-center text-foreground">
                      <Lock className="w-5 h-5" />
                    </div>
                    <p className="font-serif text-2xl font-semibold text-foreground">
                      Chef sign-in required
                    </p>
                    <p className="text-sm text-muted-foreground max-w-xs mx-auto">
                      Enter the kitchen passcode to open {pageTitle}.
                    </p>
                    <div className="pt-2 flex items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={handleLogin}
                        className="h-10 px-5 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 cursor-pointer"
                      >
                        Unlock Kitchen
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate("/", { replace: true })}
                        className="h-10 px-4 rounded-full border border-border text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
                      >
                        Browse Recipes
                      </button>
                    </div>
                  </m.div>
                )}
              </AnimatePresence>
            </main>
          </div>

          {/* Full-Page Editorial Recipe Detail View (lazy-loaded on demand; prefetched on card hover/touch) */}
          {(hasOpenedRecipeModal || isDetailOpen) && (
            <ViewErrorBoundary fallbackLabel="Recipe" onReset={handleCloseRecipeModal}>
              <Suspense
                fallback={
                  isDetailOpen ? (
                    <div
                      role="status"
                      aria-live="polite"
                      className="fixed inset-0 z-50 bg-background flex flex-col pt-safe"
                    >
                      <header className="h-16 shrink-0 border-b border-border/80 px-4 md:px-6 flex items-center justify-between">
                        <div className="h-4 w-40 rounded-md bg-muted animate-pulse" />
                        <button
                          type="button"
                          onClick={handleCloseRecipeModal}
                          className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                          aria-label="Back to recipes"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </header>
                      <div className="flex-1 max-w-4xl w-full mx-auto px-4 md:px-8 py-8 space-y-6">
                        <div className="h-9 w-2/3 rounded-lg bg-muted animate-pulse" />
                        <div className="aspect-[16/9] max-h-80 w-full rounded-2xl bg-muted animate-pulse" />
                        <div className="space-y-3">
                          <div className="h-4 w-full rounded bg-muted animate-pulse" />
                          <div className="h-4 w-5/6 rounded bg-muted animate-pulse" />
                          <div className="h-4 w-2/3 rounded bg-muted animate-pulse" />
                        </div>
                      </div>
                    </div>
                  ) : null
                }
              >
                <RecipeModal
                  isOpen={isDetailOpen}
                  recipe={activeRecipe}
                  isAdmin={isAdmin}
                  isBookmarked={!!activeRecipe?.id && bookmarkedRecipeIds.has(activeRecipe.id)}
                  isBookmarkMenuOpen={
                    !!activeRecipe?.id && bookmarkMenu?.recipe.id === activeRecipe.id
                  }
                  isSuspended={Boolean(bookmarkMenu)}
                  isCookingModeOpen={isCookingModeOpen}
                  onCookingModeChange={handleCookingModeChange}
                  recipePath={activeRecipePath}
                  shareUrl={activeShareUrl}
                  onBookmark={handleBookmarkRecipe}
                  onClose={handleCloseRecipeModal}
                  onEdit={handleEditTrigger}
                  onDelete={handleDeleteRecipe}
                  onAddToCalendar={handleAddToCalendar}
                />
              </Suspense>
            </ViewErrorBoundary>
          )}

          {/* Cold Deep-Link Loading Skeleton Overlay */}
          {isRecipeDeepLinkLoading && (
            <div
              role="status"
              aria-live="polite"
              className="fixed inset-0 z-50 bg-background flex flex-col pt-safe"
            >
              <header className="h-16 shrink-0 border-b border-border/80 px-4 md:px-6 flex items-center justify-between">
                <div className="h-4 w-40 rounded-md bg-muted animate-pulse" />
                <button
                  type="button"
                  onClick={() => navigate("/", { replace: true })}
                  className="inline-flex items-center justify-center w-11 h-11 [@media(hover:hover)_and_(pointer:fine)]:w-9 [@media(hover:hover)_and_(pointer:fine)]:h-9 rounded-full border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                  aria-label="Back to recipes"
                >
                  <X className="w-4 h-4" />
                </button>
              </header>
              <div className="flex-1 max-w-4xl w-full mx-auto px-4 md:px-8 py-8 space-y-6">
                <div className="h-9 w-2/3 rounded-lg bg-muted animate-pulse" />
                <div className="aspect-[16/9] max-h-80 w-full rounded-2xl bg-muted animate-pulse" />
                <div className="space-y-3">
                  <div className="h-4 w-full rounded bg-muted animate-pulse" />
                  <div className="h-4 w-5/6 rounded bg-muted animate-pulse" />
                  <div className="h-4 w-2/3 rounded bg-muted animate-pulse" />
                </div>
              </div>
            </div>
          )}

          {/* Clean Recipe Not Found Overlay */}
          {isRecipeNotFound && (
            <div
              ref={recipeNotFoundRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label="Recipe not found"
              className="fixed inset-0 z-50 bg-background flex flex-col pt-safe outline-none"
            >
              <header className="h-16 shrink-0 border-b border-border/80 px-4 md:px-6 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => navigate("/", { replace: true })}
                  className="inline-flex items-center gap-2 min-h-11 text-sm font-medium text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>All Recipes</span>
                </button>
              </header>
              <div className="flex-1 flex items-center justify-center p-6">
                <div className="max-w-sm w-full text-center space-y-3">
                  <p className="font-serif text-3xl font-semibold text-foreground">
                    Recipe not found
                  </p>
                  <p className="text-sm text-muted-foreground">
                    This recipe link may have been removed or mistyped.
                  </p>
                  <div className="pt-3">
                    <button
                      type="button"
                      onClick={() => navigate("/", { replace: true })}
                      className="h-11 px-5 rounded-full bg-foreground text-background text-sm font-medium hover:opacity-85 transition-opacity cursor-pointer"
                    >
                      Browse All Recipes
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Save to Collection Dropdown (lazy-loaded on demand) */}
          {bookmarkMenu && (
            <ViewErrorBoundary
              fallbackLabel="Collections"
              onReset={() => setBookmarkMenu(null)}
            >
              <Suspense fallback={null}>
                <CollectionPickerModal
                  recipe={bookmarkMenu.recipe}
                  anchorEl={bookmarkMenu.anchorEl}
                  collections={collections}
                  validRecipeIds={recipeIdSet}
                  onClose={() => setBookmarkMenu(null)}
                  onToggleRecipeInCollection={handleToggleRecipeInCollection}
                  onCreateCollection={handleCreateCollection}
                />
              </Suspense>
            </ViewErrorBoundary>
          )}

          {/* Mobile Bottom Navigation Bar (Admin) */}
          {isAdmin && (
            <nav
              aria-label="Primary mobile navigation"
              className={`md:hidden fixed bottom-0 left-0 right-0 bg-background/90 backdrop-blur-md border-t border-border px-safe-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] flex items-center justify-around z-40 ${
                isDetailOpen ? "print:hidden" : ""
              }`}
            >
              {[
                { id: "recipes", label: "Recipes", path: "/", Icon: BookOpen },
                { id: "mealPlan", label: "Planner", path: "/planner", Icon: Calendar },
                { id: "addRecipe", label: "Add", path: "/add", Icon: Plus },
              ].map(({ id, label, path, Icon }) => {
                const active = currentTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => {
                      if (id !== currentTab && !confirmDiscardDirtyForm()) return;
                      if (id === "addRecipe" || id === "recipes") setDraftRecipe(null);
                      navigate(path);
                    }}
                    className={`relative min-h-11 flex flex-col items-center justify-center gap-1 py-1.5 px-5 rounded-full transition-colors duration-200 cursor-pointer ${
                      active ? "text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    {active && (
                      <m.span
                        layoutId="mobile-bottom-nav-pill"
                        transition={APPLE_SEGMENT_SPRING}
                        className="absolute inset-0 rounded-full bg-secondary/90 border border-border/60"
                        aria-hidden="true"
                      />
                    )}
                    <Icon
                      className={`relative z-10 w-5 h-5 ${
                        active ? "stroke-[2.2]" : "stroke-[1.7]"
                      }`}
                    />
                    <span className="relative z-10 text-[11px] font-medium">{label}</span>
                  </button>
                );
              })}
            </nav>
          )}

          {/* Admin & Data Control Modal */}
          <AdminPanelModal
            isOpen={isAdminPanelOpen && isAdmin}
            dialogRef={adminModalRef}
            isUsingLocalStorage={isUsingLocalStorage}
            recipesCount={recipes.length}
            adminFeedback={adminFeedback}
            isSyncingLocal={isSyncingLocal}
            isBackfillingSlugs={isBackfillingSlugs}
            isRegeneratingMeasurements={isRegeneratingMeasurements}
            regenProgress={regenProgress}
            onClose={handleCloseAdmin}
            onExport={handleExportRecipes}
            onImport={handleImportRecipes}
            onSyncLocal={handleSyncLocalStorage}
            onBackfillSlugs={handleBackfillSlugs}
            onRegenerateMeasurements={handleRegenerateMeasurements}
            onLogout={handleLogout}
          />

          {/* Chef Sign In Modal */}
          <LoginModal
            isOpen={isLoginModalOpen}
            dialogRef={loginModalRef}
            authError={authError}
            onClearAuthError={handleClearAuthError}
            onClose={handleCloseLoginModal}
            onSubmitPasscode={submitPasscode}
          />

          {/* Transient Status Toast (offline write queued / orphaned meal link) */}
          <AnimatePresence>
            {statusToast && (
              <m.div
                role="status"
                aria-live="polite"
                initial={{ opacity: 0, y: 16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 16, scale: 0.96 }}
                transition={{ duration: 0.2 }}
                className={`fixed left-1/2 -translate-x-1/2 z-[70] max-w-[calc(100vw-2rem)] rounded-full bg-foreground text-background border border-border px-4 py-2.5 text-xs font-medium shadow-lg flex items-center gap-2 print:hidden ${
                  isAdmin
                    ? "bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] md:bottom-5"
                    : "bottom-[max(1.25rem,env(safe-area-inset-bottom,0px))]"
                }`}
              >
                <Check className="w-3.5 h-3.5 text-primary shrink-0" strokeWidth={2.5} />
                <span className="truncate">{statusToast}</span>
              </m.div>
            )}
          </AnimatePresence>

          {shouldMountInstallPopup && (
            <Suspense fallback={null}>
              <PWAInstallPopup suppressed={isAnyOverlayOpen} />
            </Suspense>
          )}
          <OfflineIndicator hasBottomNav={isAdmin} />
        </div>
      </MotionConfig>
    </LazyMotion>
  );
}
