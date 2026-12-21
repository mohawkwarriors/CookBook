import React, { useState, useEffect, useMemo, useRef, useCallback, Suspense, useDeferredValue } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  collection,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  orderBy,
  writeBatch,
} from "firebase/firestore";
import { db } from "./lib/firebase";
import { Recipe, MealPlanEntry, RecipeFilters, RecipeCollection } from "./types";
import RecipeCard from "./components/RecipeCard";
import RecipeModal from "./components/RecipeModal";
import CookbookLogo from "./components/CookbookLogo";
import { PWAInstallPopup } from "./components/PWAInstallPopup";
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
  slugifyTitle,
  getRecipeSlug,
  generateUniqueSlug,
  findRecipeBySlugOrId,
  getCollectionSlug,
  findCollectionBySlugOrId,
} from "./lib/slugs";
import { buildWeightedRecipeSearchIndex, scoreRecipeSearchMatch } from "./lib/recipeSearch";
import {
  enrichRecipeMeasurements,
  sanitizeIngredientForStorage,
} from "./lib/ingredientMeasurements";
import { enrichRecipeMeasurementsWithAI } from "./lib/ingredientMeasurementsClient";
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
} from "lucide-react";

const MealPlanner = lazyWithRetry(() => import("./components/MealPlanner"), "meal-planner");
const RecipeFormModal = lazyWithRetry(() => import("./components/RecipeFormModal"), "recipe-form");
const CollectionPickerModal = lazyWithRetry(
  () => import("./components/CollectionPickerModal"),
  "collection-picker"
);

const INITIAL_FILTERS: RecipeFilters = {
  searchQuery: "",
  cuisine: "All",
  mealType: "All",
  maxCookingTime: 9999,
};

const PAGE_SIZE = 24;

const CUISINES = [
  "All", "Desi", "Persian", "Middle Eastern", "American", "Italian", "Mexican",
  "Asian", "Thai", "Mediterranean", "French", "Japanese", "Caribbean", "Other",
];

const MEAL_TYPE_CHIPS = ["Main", "Starter", "Side", "Dessert", "Snack", "Drink"] as const;

type SortOrder = "newest" | "quickest" | "az";

async function loadStarterRecipes(): Promise<Recipe[]> {
  const mod = await import("./data/starterRecipes");
  return mod.STARTER_RECIPES;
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

export default function App() {
  const { route, navigate, goBackOr } = useAppRoute();
  const initialCachedRecipes = useMemo(() => readCachedRecipes(), []);
  const initialCachedMeals = useMemo(() => readCachedMeals(), []);
  const initiallyOffline = typeof navigator !== "undefined" && navigator.onLine === false;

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
    } catch {}
    return [];
  });
  const [collectionsUsingLocal, setCollectionsUsingLocal] = useState(true);
  const [bookmarkMenu, setBookmarkMenu] = useState<{
    recipe: Recipe;
    anchorEl: HTMLElement | null;
  } | null>(null);
  const [isAddingCollection, setIsAddingCollection] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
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
  const [loadingMeals, setLoadingMeals] = useState(() => initialCachedMeals === null && !initiallyOffline);
  const [collectionsLoaded, setCollectionsLoaded] = useState(() => initiallyOffline);
  const [isUsingLocalStorage, setIsUsingLocalStorage] = useState(false);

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

  // Ephemeral preview / draft states (for unsaved RecipeBuilderGame outputs)
  const [ephemeralPreviewRecipe, setEphemeralPreviewRecipe] = useState<Recipe | null>(null);
  const [draftRecipe, setDraftRecipe] = useState<Recipe | null>(null);
  const [isSavingRecipe, setIsSavingRecipe] = useState(false);
  const [isBackfillingSlugs, setIsBackfillingSlugs] = useState(false);
  const [isRegeneratingMeasurements, setIsRegeneratingMeasurements] = useState(false);
  const [regenProgress, setRegenProgress] = useState<string | null>(null);
  const returnTargetRef = useRef<{ scrollY: number; recipeId?: string } | null>(null);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [isAdminPanelOpen, setIsAdminPanelOpen] = useState(false);
  const [adminFeedback, setAdminFeedback] = useState<string | null>(null);
  const [isSyncingLocal, setIsSyncingLocal] = useState(false);
  const [passcode, setPasscode] = useState("");

  // Derived navigation state from URL route
  const currentTab: "recipes" | "mealPlan" | "addRecipe" =
    route.kind === "planner"
      ? "mealPlan"
      : route.kind === "add" || route.kind === "edit" || route.kind === "builder"
      ? "addRecipe"
      : route.kind === "recipe"
      ? route.backgroundTab
      : "recipes";

  const activeCollection = useMemo(() => {
    if (route.kind !== "collection") return null;
    return findCollectionBySlugOrId(collections, route.param);
  }, [route, collections]);

  const activeCollectionId = activeCollection?.id ?? null;
  const isCollectionNotFound =
    route.kind === "collection" && !activeCollection && collectionsLoaded && !loadingRecipes;

  // O(N) slug map built once per recipes update (avoids O(N^2) work inside card render loops)
  const recipeSlugMap = useMemo(() => {
    const map = new Map<Recipe, string>();
    const claimed = new Set<string>();
    for (const r of recipes) {
      if (typeof r.slug === "string" && r.slug.trim()) {
        const s = r.slug.trim().toLowerCase();
        map.set(r, s);
        claimed.add(s);
      }
      if (Array.isArray(r.previousSlugs)) {
        for (const prev of r.previousSlugs) {
          if (typeof prev === "string" && prev.trim()) {
            claimed.add(prev.trim().toLowerCase());
          }
        }
      }
    }
    for (const r of recipes) {
      if (map.has(r)) continue;
      const base = slugifyTitle(r.title);
      if (!claimed.has(base)) {
        map.set(r, base);
        claimed.add(base);
      } else {
        let suffix = 2;
        while (claimed.has(`${base}-${suffix}`)) suffix += 1;
        const candidate = `${base}-${suffix}`;
        map.set(r, candidate);
        claimed.add(candidate);
      }
    }
    return map;
  }, [recipes]);

  const getSlugForRecipe = useCallback(
    (recipe: Recipe) => recipeSlugMap.get(recipe) ?? getRecipeSlug(recipe, recipes),
    [recipeSlugMap, recipes]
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
  const isCookingModeOpen = route.kind === "recipe" && route.cook && Boolean(recipeRouteMatch?.recipe);
  const editingRecipe =
    route.kind === "edit" ? editRouteMatch?.recipe ?? null : route.kind === "add" ? draftRecipe : null;

  const isRecipeDeepLinkLoading =
    (route.kind === "recipe" && !recipeRouteMatch && loadingRecipes) ||
    (route.kind === "rootFallback" && !rootFallbackMatch && loadingRecipes);

  const isRecipeNotFound =
    (route.kind === "recipe" && !recipeRouteMatch && !loadingRecipes) ||
    (route.kind === "rootFallback" && !rootFallbackMatch && !loadingRecipes);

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
      const canonical = buildCollectionPath(getCollectionSlug(activeCollection, collections));
      if (currentPath !== canonical) {
        navigate(canonical, { replace: true });
      }
    }
  }, [route, recipeRouteMatch, editRouteMatch, activeCollection, collections, getSlugForRecipe, navigate]);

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
      document.title = editingRecipe ? `Edit ${editingRecipe.title} — Cookbook` : "Edit Recipe — Cookbook";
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
        setPasscode("");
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

  const handleLogin = () => {
    setAuthError(null);
    setIsLoginModalOpen(true);
  };

  const submitPasscode = (e: React.FormEvent) => {
    e.preventDefault();
    if (passcode.toLowerCase() === "yes chef") {
      try {
        localStorage.setItem("cookbook_admin", "true");
      } catch {
        // ignore storage errors
      }
      setIsAdmin(true);
      setDbError(null);
      setIsLoginModalOpen(false);
      setPasscode("");
      setAuthError(null);
    } else {
      setAuthError("Incorrect passcode.");
    }
  };

  const handleLogout = () => {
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
  };

  const handleLogoClick = () => {
    setEphemeralPreviewRecipe(null);
    setDraftRecipe(null);
    setFilters(INITIAL_FILTERS);
    setShowMoreFilters(false);
    setMobileMenuOpen(false);
    navigate("/");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleExportRecipes = () => {
    try {
      const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(recipes, null, 2));
      const downloadAnchor = document.createElement("a");
      downloadAnchor.setAttribute("href", dataStr);
      downloadAnchor.setAttribute("download", `cookbook-backup-${new Date().toISOString().slice(0, 10)}.json`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
      setAdminFeedback("Backup exported successfully!");
    } catch (err) {
      setAdminFeedback("Export failed: " + String(err));
    }
  };

  const handleImportRecipes = (e: React.ChangeEvent<HTMLInputElement>) => {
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
        let addedCount = 0;
        const currentTitles = new Set(recipes.map((r) => r.title.trim().toLowerCase()));
        const runningSlugItems = recipes.map((r) => ({
          id: r.id,
          slug: r.slug,
          previousSlugs: r.previousSlugs,
          title: r.title,
        }));
        const newlyAddedLocal: Recipe[] = [];

        for (const item of imported) {
          if (item && item.title && !currentTitles.has(item.title.trim().toLowerCase())) {
            const { id: _id, ...rawItem } = item;
            const cleanItem = Array.isArray(rawItem.ingredients)
              ? enrichRecipeMeasurements(rawItem as Recipe).recipe
              : rawItem;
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
              } as Recipe);
              runningSlugItems.push({ id: localId, slug, previousSlugs: undefined, title: cleanItem.title });
            } else {
              await addDoc(collection(db, "recipes"), {
                ...cleanItem,
                slug,
                createdAt,
              });
              runningSlugItems.push({ id: undefined, slug, previousSlugs: undefined, title: cleanItem.title });
            }

            currentTitles.add(cleanItem.title.trim().toLowerCase());
            addedCount++;
          }
        }

        if (isUsingLocalStorage && newlyAddedLocal.length > 0) {
          const updated = [...newlyAddedLocal, ...recipes];
          setRecipes(updated);
          try {
            localStorage.setItem("zest_recipes", JSON.stringify(updated));
          } catch {
            // ignore quota errors
          }
        }

        setAdminFeedback(
          isUsingLocalStorage
            ? `Imported ${addedCount} recipes into local storage!`
            : `Imported ${addedCount} recipes successfully into database!`
        );
      } catch (err: any) {
        console.error("Error importing recipes:", err);
        setAdminFeedback(`Import failed: ${err?.message || "Could not save imported recipes."}`);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleSyncLocalStorage = async () => {
    setIsSyncingLocal(true);
    try {
      const stored = localStorage.getItem("zest_recipes");
      if (!stored) {
        setAdminFeedback("No local recipes cache found. Cloud is currently up to date!");
        setIsSyncingLocal(false);
        return;
      }
      const localList = JSON.parse(stored) as Recipe[];
      if (!Array.isArray(localList)) {
        setAdminFeedback("Local recipes cache is empty.");
        setIsSyncingLocal(false);
        return;
      }
      const cloudTitles = new Set(recipes.map((r) => r.title.trim().toLowerCase()));
      const cloudIds = new Set(recipes.map((r) => r.id));
      const missing = localList.filter(
        (lr) => lr && lr.title && !cloudIds.has(lr.id) && !cloudTitles.has(lr.title.trim().toLowerCase())
      );
      if (missing.length === 0) {
        setAdminFeedback("All recipes in local cache are already synced to Firestore!");
      } else {
        const runningSlugItems = recipes.map((r) => ({
          id: r.id,
          slug: r.slug,
          previousSlugs: r.previousSlugs,
          title: r.title,
        }));
        for (const item of missing) {
          const { id, ...rawItem } = item;
          const cleanItem = Array.isArray(rawItem.ingredients)
            ? enrichRecipeMeasurements(rawItem as Recipe).recipe
            : rawItem;
          const slug = generateUniqueSlug(cleanItem.title, runningSlugItems);
          await addDoc(collection(db, "recipes"), {
            ...cleanItem,
            slug,
            createdAt: cleanItem.createdAt || new Date().toISOString(),
          });
          runningSlugItems.push({ id: undefined, slug, previousSlugs: undefined, title: cleanItem.title });
        }
        setAdminFeedback(`Recovered and uploaded ${missing.length} local recipe(s) to Firestore!`);
      }
    } catch (err) {
      setAdminFeedback("Sync error: " + String(err));
    } finally {
      setIsSyncingLocal(false);
    }
  };

  const handleBackfillSlugs = async () => {
    if (isUsingLocalStorage) {
      setAdminFeedback("Connect to Firestore first to backfill permanent URL slugs.");
      return;
    }
    setIsBackfillingSlugs(true);
    try {
      const missing = recipes.filter(
        (r): r is Recipe & { id: string } =>
          Boolean(r.id) && (!r.slug || !r.slug.trim())
      );
      if (missing.length === 0) {
        setAdminFeedback("All recipes already have permanent URL slugs!");
        return;
      }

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
            runningSlugItems.push({ id: recipe.id, slug, previousSlugs: recipe.previousSlugs, title: recipe.title });
          }
          updatedCount += 1;
        }
        await batch.commit();
      }

      setAdminFeedback(`Saved permanent URL slugs for ${updatedCount} recipe(s)!`);
    } catch (err) {
      setAdminFeedback("Slug backfill error: " + String(err));
    } finally {
      setIsBackfillingSlugs(false);
    }
  };

  const handleRegenerateMeasurements = async () => {
    if (recipes.length === 0) {
      setAdminFeedback("No recipes found to regenerate.");
      return;
    }
    setIsRegeneratingMeasurements(true);
    setRegenProgress(`0 / ${recipes.length}`);
    try {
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
        try {
          localStorage.setItem("zest_recipes", JSON.stringify(enrichedRecipes));
        } catch {}
        setAdminFeedback(
          `Regenerated Cups & Gram units for ${enrichedRecipes.length} local recipe(s) (${gramsDefaultCount} default to Grams, ${cupsDefaultCount} default to Cups).`
        );
        return;
      }

      const CHUNK_SIZE = 450;
      let updatedCount = 0;
      const withIds = enrichedRecipes.filter(
        (r): r is Recipe & { id: string } => Boolean(r.id)
      );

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
        await batch.commit();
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
  };

  const loadRecipesFromLocalStorage = useCallback(() => {
    setIsUsingLocalStorage(true);
    const cached = readCachedRecipes();
    if (cached && cached.length > 0) {
      setRecipes(cached);
      setLoadingRecipes(false);
    } else {
      loadStarterRecipes()
        .then((starters) => {
          setRecipes((prev) => (prev.length > 0 ? prev : starters));
        })
        .catch(() => {})
        .finally(() => {
          setLoadingRecipes(false);
        });
    }
  }, []);

  const loadMealsFromLocalStorage = useCallback(() => {
    const cached = readCachedMeals();
    setMealPlan(cached ?? []);
    setLoadingMeals(false);
  }, []);

  useEffect(() => {
    let unsubscribeRecipes = () => {};
    let unsubscribeMealPlan = () => {};
    let recipesSnapshotReceived = false;
    let mealsSnapshotReceived = false;

    const fallbackTimer = setTimeout(() => {
      if (!recipesSnapshotReceived) {
        const cached = readCachedRecipes();
        if (cached && cached.length > 0) {
          setRecipes((prev) => (prev.length > 0 ? prev : cached));
          setLoadingRecipes(false);
        } else {
          loadStarterRecipes()
            .then((starters) => {
              setRecipes((prev) => (prev.length > 0 ? prev : starters));
            })
            .catch(() => {})
            .finally(() => {
              setLoadingRecipes(false);
            });
        }
      }
      if (!mealsSnapshotReceived) {
        setLoadingMeals(false);
      }
      setCollectionsLoaded(true);
    }, 4500);

    try {
      const qRecipes = query(collection(db, "recipes"), orderBy("createdAt", "desc"));
      unsubscribeRecipes = onSnapshot(
        qRecipes,
        (snapshot) => {
          // Guard against cold deep-link false 404 flashes: when IndexedDB cache is initially empty
          // and the browser is online, keep loadingRecipes=true until the server snapshot arrives.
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
          setIsUsingLocalStorage(false);
          setDbError(null);
        },
        (error: any) => {
          recipesSnapshotReceived = true;
          if (error?.code === "permission-denied") {
            setDbError("Database is secure but Rules are blocking access. Please update your Firestore Security Rules.");
          } else {
            console.warn("Firestore recipes listener failed, using local storage:", error);
          }
          loadRecipesFromLocalStorage();
        }
      );

      const qMeals = query(collection(db, "mealPlan"), orderBy("date", "asc"));
      unsubscribeMealPlan = onSnapshot(
        qMeals,
        (snapshot) => {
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
          mealsSnapshotReceived = true;
          if (error?.code === "permission-denied") {
            setDbError("Database is secure but Rules are blocking access. Please update your Firestore Security Rules.");
          } else {
            console.warn("Firestore mealPlan listener failed, using local storage:", error);
          }
          loadMealsFromLocalStorage();
        }
      );
      let unsubscribeCollections = () => {};
      try {
        const qCollections = query(collection(db, "collections"), orderBy("createdAt", "desc"));
        unsubscribeCollections = onSnapshot(
          qCollections,
          (snapshot) => {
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
            // Silently fall back to localStorage if Firestore rules don't expose /collections yet
            setCollectionsUsingLocal(true);
            setCollectionsLoaded(true);
          }
        );
      } catch {
        setCollectionsUsingLocal(true);
        setCollectionsLoaded(true);
      }

      return () => {
        clearTimeout(fallbackTimer);
        unsubscribeRecipes();
        unsubscribeMealPlan();
        unsubscribeCollections();
      };
    } catch (err) {
      recipesSnapshotReceived = true;
      mealsSnapshotReceived = true;
      console.error("Firebase connections failed, defaulting to local storage.", err);
      loadRecipesFromLocalStorage();
      loadMealsFromLocalStorage();
    }

    return () => {
      clearTimeout(fallbackTimer);
      unsubscribeRecipes();
      unsubscribeMealPlan();
    };
  }, [loadRecipesFromLocalStorage, loadMealsFromLocalStorage]);

  const handleSaveRecipe = async (recipeData: Omit<Recipe, "id" | "createdAt">): Promise<string | undefined> => {
    let savedId: string | undefined = editingRecipe?.id;
    // Automatically compute Cups/Grams conversions, clean dual-unit names, and detect default unit system
    const enrichedRecipeData = await enrichRecipeMeasurementsWithAI(recipeData, {
      previousIngredients: editingRecipe?.id ? editingRecipe.ingredients : undefined,
    });
    // Keep existing slug immutable on edit so shared links never break; generate once for new/legacy recipes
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
          r.id === editingRecipe.id ? { ...dataWithSlug, id: editingRecipe.id, createdAt: editingRecipe.createdAt } : r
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
      try {
        localStorage.setItem("zest_recipes", JSON.stringify(updatedRecipes));
      } catch {}
    } else {
      if (editingRecipe && editingRecipe.id) {
        const docRef = doc(db, "recipes", editingRecipe.id);
        await updateDoc(docRef, { ...dataWithSlug });
      } else {
        const newDoc = await addDoc(collection(db, "recipes"), {
          ...dataWithSlug,
          createdAt: new Date().toISOString(),
        });
        savedId = newDoc.id;
      }
    }
    setDraftRecipe(null);
    return savedId;
  };

  const handleDeleteRecipe = async (id: string) => {
    // Replace the active recipe/edit URL immediately so optimistic Firestore removal never
    // flashes "Recipe not found" or leaves a dead URL in Forward history.
    if (
      (route.kind === "recipe" && recipeRouteMatch?.recipe.id === id) ||
      (route.kind === "edit" && editRouteMatch?.recipe.id === id)
    ) {
      const target =
        route.kind === "recipe" && route.backgroundTab === "mealPlan" ? "/planner" : "/";
      navigate(target, { replace: true });
    }

    if (isUsingLocalStorage) {
      const updated = recipes.filter((r) => r.id !== id);
      setRecipes(updated);
      try {
        localStorage.setItem("zest_recipes", JSON.stringify(updated));
      } catch {}
      const updatedMeals = mealPlan.filter((m) => m.recipeId !== id);
      setMealPlan(updatedMeals);
      try {
        localStorage.setItem("zest_meals", JSON.stringify(updatedMeals));
      } catch {}
    } else {
      await deleteDoc(doc(db, "recipes", id));
      const linkedMeals = mealPlan.filter((m) => m.recipeId === id);
      for (const meal of linkedMeals) {
        if (meal.id) {
          await deleteDoc(doc(db, "mealPlan", meal.id));
        }
      }
    }

    // Prune deleted recipe ID from any collections referencing it
    const affectedCollections = collections.filter((c) => c.recipeIds.includes(id));
    if (affectedCollections.length > 0) {
      if (collectionsUsingLocal || isUsingLocalStorage) {
        const nextCollections = collections.map((c) =>
          c.recipeIds.includes(id)
            ? { ...c, recipeIds: c.recipeIds.filter((rid) => rid !== id) }
            : c
        );
        setCollections(nextCollections);
        try {
          localStorage.setItem("cookbook_collections", JSON.stringify(nextCollections));
        } catch {}
      } else {
        for (const col of affectedCollections) {
          try {
            await updateDoc(doc(db, "collections", col.id), {
              recipeIds: col.recipeIds.filter((rid) => rid !== id),
            });
          } catch (err) {
            console.warn("Could not prune recipe from collection:", col.id, err);
          }
        }
      }
    }
  };

  const handleAddToCalendar = async (entryData: Omit<MealPlanEntry, "id">) => {
    if (isUsingLocalStorage) {
      const newEntry: MealPlanEntry = {
        ...entryData,
        id: `meal-${Date.now()}`,
      };
      const updated = [...mealPlan, newEntry];
      setMealPlan(updated);
      try {
        localStorage.setItem("zest_meals", JSON.stringify(updated));
      } catch {}
    } else {
      await addDoc(collection(db, "mealPlan"), entryData);
    }
  };

  const handleRemoveMeal = async (id: string) => {
    if (isUsingLocalStorage) {
      const updated = mealPlan.filter((m) => m.id !== id);
      setMealPlan(updated);
      try {
        localStorage.setItem("zest_meals", JSON.stringify(updated));
      } catch {}
    } else {
      await deleteDoc(doc(db, "mealPlan", id));
    }
  };

  const handleEditTrigger = (recipe: Recipe) => {
    returnTargetRef.current = {
      scrollY: currentTab === "recipes" ? window.scrollY : 0,
      recipeId: recipe.id,
    };
    setEphemeralPreviewRecipe(null);
    if (recipe.id) {
      const slug = getSlugForRecipe(recipe);
      navigate(buildEditRecipePath(slug), { replace: route.kind === "recipe" });
    } else {
      setDraftRecipe(recipe);
      navigate("/add", { replace: route.kind === "recipe" });
    }
  };

  const handleViewRecipeFromCalendar = useCallback(
    (recipeId: string) => {
      const found = recipes.find((r) => r.id === recipeId);
      if (found) {
        navigate(buildRecipePath(getSlugForRecipe(found)), { backgroundTab: "mealPlan" });
      }
    },
    [recipes, getSlugForRecipe, navigate]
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
        if (prev?.recipe.id && prev.recipe.id === recipe.id && prev.anchorEl === (anchorEl ?? null)) {
          return null;
        }
        return { recipe, anchorEl: anchorEl ?? null };
      });
    },
    []
  );

  const persistCollectionsLocal = (next: RecipeCollection[]) => {
    setCollections(next);
    try {
      localStorage.setItem("cookbook_collections", JSON.stringify(next));
    } catch {}
  };

  const handleCreateCollection = async (name: string, initialRecipeId?: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const slug = generateUniqueSlug(trimmed, collections);
    const payload = {
      name: trimmed,
      slug,
      recipeIds: initialRecipeId ? [initialRecipeId] : [],
      createdAt: new Date().toISOString(),
    };

    if (!collectionsUsingLocal) {
      try {
        await addDoc(collection(db, "collections"), payload);
        return;
      } catch {
        setCollectionsUsingLocal(true);
      }
    }

    const newCol: RecipeCollection = {
      id: `col-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ...payload,
    };
    persistCollectionsLocal([newCol, ...collections]);
  };

  const handleToggleRecipeInCollection = async (collectionId: string, recipeId: string) => {
    const target = collections.find((c) => c.id === collectionId);
    if (!target) return;

    const exists = target.recipeIds.includes(recipeId);
    const nextIds = exists
      ? target.recipeIds.filter((id) => id !== recipeId)
      : [...target.recipeIds, recipeId];

    if (!collectionsUsingLocal && !collectionId.startsWith("col-")) {
      try {
        await updateDoc(doc(db, "collections", collectionId), { recipeIds: nextIds });
        return;
      } catch {
        setCollectionsUsingLocal(true);
      }
    }

    const next = collections.map((c) =>
      c.id === collectionId ? { ...c, recipeIds: nextIds } : c
    );
    persistCollectionsLocal(next);
  };

  const handleDeleteCollection = async (collectionId: string) => {
    if (activeCollectionId === collectionId) {
      navigate("/", { replace: true });
    }

    if (!collectionsUsingLocal && !collectionId.startsWith("col-")) {
      try {
        await deleteDoc(doc(db, "collections", collectionId));
        return;
      } catch {
        setCollectionsUsingLocal(true);
      }
    }

    persistCollectionsLocal(collections.filter((c) => c.id !== collectionId));
  };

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

  // Precomputed weighted search index (rebuilt only when recipes change) + deferred query for 60fps typing
  const recipeSearchIndex = useMemo(() => buildWeightedRecipeSearchIndex(recipes), [recipes]);
  const deferredSearchQuery = useDeferredValue(filters.searchQuery);

  // Filtered & Sorted Recipes
  const filteredRecipes = useMemo(() => {
    const activeIds = activeCollection ? new Set(activeCollection.recipeIds) : null;
    const hasSearchQuery = Boolean(deferredSearchQuery.trim());
    const relevanceScores = hasSearchQuery ? new Map<Recipe, number>() : null;

    const list = recipes.filter((recipe) => {
      if (activeIds && (!recipe.id || !activeIds.has(recipe.id))) {
        return false;
      }

      let matchesSearch = true;
      if (hasSearchQuery) {
        const entry = recipeSearchIndex.get(recipe);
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
      return [...list].sort((a, b) => (relevanceScores.get(b) ?? 0) - (relevanceScores.get(a) ?? 0));
    }
    return list;
  }, [
    recipes,
    recipeSearchIndex,
    deferredSearchQuery,
    filters.cuisine,
    filters.mealType,
    filters.maxCookingTime,
    sortOrder,
    activeCollection,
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

  const cycleSortOrder = () => {
    setSortOrder((prev) => (prev === "newest" ? "quickest" : prev === "quickest" ? "az" : "newest"));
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

  const applyQuickCollection = (patch: Partial<RecipeFilters>) => {
    setFilters({ ...INITIAL_FILTERS, ...patch });
    setMobileMenuOpen(false);
    navigate("/");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground select-none">
      {/* Brand Header */}
      <div className="h-16 px-4 flex items-center justify-between border-b border-sidebar-border/60 shrink-0">
        <button
          type="button"
          onClick={handleLogoClick}
          onDoubleClick={isAdmin ? () => setIsAdminPanelOpen(true) : handleLogin}
          className="flex items-center gap-2.5 text-left focus:outline-none group cursor-pointer"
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
            <span className="text-[9px] uppercase tracking-[0.2em] text-muted-foreground mt-0.5">
              Kitchen Archive
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="md:hidden w-9 h-9 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-sidebar-accent cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Sidebar Nav Groups */}
      <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-4 space-y-5">
        {/* Primary & Admin Kitchen Navigation */}
        <nav className="space-y-1">
          <div className="px-1 mb-2 flex items-center gap-2">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-primary/14 text-primary-dark text-[11px] font-bold uppercase tracking-[0.09em] whitespace-nowrap">
              Kitchen
            </span>
            <span className="flex-1 h-px bg-sidebar-border" aria-hidden="true" />
          </div>

          <button
            type="button"
            onClick={() => {
              setFilters(INITIAL_FILTERS);
              setDraftRecipe(null);
              setMobileMenuOpen(false);
              navigate("/");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            className={`w-full flex items-center justify-between gap-2.5 h-9 px-2.5 rounded-lg text-sm transition-colors cursor-pointer ${
              currentTab === "recipes" && !activeCollectionId
                ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground"
            }`}
          >
            <span className="flex items-center gap-2.5 truncate">
              <BookOpen className="w-4 h-4 shrink-0" />
              <span>All Recipes</span>
            </span>
            {recipes.length > 0 && (
              <span className="text-xs font-mono tabular-nums text-muted-foreground">{recipes.length}</span>
            )}
          </button>

          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  navigate("/planner");
                }}
                className={`w-full flex items-center justify-between gap-2.5 h-9 px-2.5 rounded-lg text-sm transition-colors cursor-pointer ${
                  currentTab === "mealPlan"
                    ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                    : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground"
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Calendar className="w-4 h-4 shrink-0" />
                  <span>Meal Planner</span>
                </span>
                {mealPlan.length > 0 && (
                  <span className="text-xs font-mono tabular-nums text-muted-foreground">{mealPlan.length}</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (currentTab === "recipes") {
                    returnTargetRef.current = { scrollY: window.scrollY };
                  }
                  setDraftRecipe(null);
                  setMobileMenuOpen(false);
                  navigate("/add");
                }}
                className={`w-full flex items-center gap-2.5 h-9 px-2.5 rounded-lg text-sm transition-colors cursor-pointer ${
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
              className="w-6.5 h-6.5 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-sidebar-accent transition-colors cursor-pointer shrink-0"
              title="New collection"
              aria-label="Create new collection"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {isAddingCollection && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newCollectionName.trim()) return;
                await handleCreateCollection(newCollectionName);
                setNewCollectionName("");
                setIsAddingCollection(false);
              }}
              className="px-1 flex items-center gap-1.5"
            >
              <input
                type="text"
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                placeholder="e.g. Dinner Party"
                maxLength={60}
                autoFocus
                className="flex-1 min-w-0 h-9 sm:h-8 px-2.5 rounded-lg bg-background border border-border text-base sm:text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/20"
              />
              <button
                type="submit"
                disabled={!newCollectionName.trim()}
                className="h-9 sm:h-8 px-2.5 rounded-lg bg-foreground text-background text-[11px] font-medium hover:opacity-85 disabled:opacity-40 cursor-pointer shrink-0"
              >
                Add
              </button>
            </form>
          )}

          {collections.length === 0 && !isAddingCollection ? (
            <button
              type="button"
              onClick={() => setIsAddingCollection(true)}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg border border-dashed border-sidebar-border text-xs text-muted-foreground hover:text-foreground hover:border-foreground/30 transition-colors cursor-pointer text-left"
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
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => {
                      setFilters(INITIAL_FILTERS);
                      setMobileMenuOpen(false);
                      navigate(
                        active ? "/" : buildCollectionPath(getCollectionSlug(col, collections))
                      );
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className={`w-full flex items-center justify-between gap-2 h-9 sm:h-8 px-2.5 rounded-lg text-[13px] transition-colors cursor-pointer ${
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
        {sidebarStats.topCuisines.length > 0 && (
          <div className="space-y-1">
            <div className="px-1 mb-2 flex items-center gap-2">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-primary/14 text-primary-dark text-[11px] font-bold uppercase tracking-[0.09em] whitespace-nowrap">
                Cuisines
              </span>
              <span className="flex-1 h-px bg-sidebar-border" aria-hidden="true" />
            </div>
            <div className="space-y-0.5">
              {sidebarStats.topCuisines.map(([cuisineName, count]) => (
                <button
                  key={cuisineName}
                  type="button"
                  onClick={() => applyQuickCollection({ cuisine: cuisineName })}
                  className={`w-full flex items-center justify-between h-9 sm:h-8 px-2.5 rounded-lg text-[13px] transition-colors cursor-pointer ${
                    currentTab === "recipes" && filters.cuisine === cuisineName
                      ? "bg-sidebar-accent text-foreground font-medium"
                      : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground"
                  }`}
                >
                  <span className="truncate">{cuisineName}</span>
                  <span className="text-[11px] font-mono tabular-nums text-muted-foreground">{count}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Utility Footer */}
      <div className="px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] border-t border-sidebar-border/80 space-y-1 shrink-0">
        <button
          type="button"
          onClick={() => setIsDarkMode(!isDarkMode)}
          className="w-full flex items-center justify-between h-9 px-2.5 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-sidebar-accent transition-colors cursor-pointer"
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
              setIsAdminPanelOpen(true);
              setMobileMenuOpen(false);
            }}
            className="w-full flex items-center justify-between h-9 px-2.5 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-sidebar-accent transition-colors cursor-pointer"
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
              handleLogin();
              setMobileMenuOpen(false);
            }}
            className="w-full flex items-center justify-between h-9 px-2.5 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-sidebar-accent transition-colors cursor-pointer"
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

  return (
    <div className="min-h-svh w-full flex bg-background text-foreground font-sans transition-colors duration-200">
      {/* Desktop Collapsible Sidebar (Cook Well App Shell) */}
      <aside
        className={`hidden md:block shrink-0 self-start border-r border-sidebar-border transition-[width] duration-200 ease-out overflow-hidden sticky top-0 h-dvh ${
          sidebarOpen ? "w-64" : "w-0 border-r-0"
        }`}
      >
        <div className="w-64 h-full">{renderSidebarContent()}</div>
      </aside>

      {/* Mobile Slide-Over Sidebar Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileMenuOpen(false)}
              className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
            />
            <motion.div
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
              {renderSidebarContent()}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Inset Column */}
      <div className="flex-1 flex flex-col min-w-0 bg-background">
        {/* Alert Banners */}
        {dbError && (
          <div className="w-full bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 px-4 py-2 text-xs text-center font-medium border-b border-amber-200 dark:border-amber-900/50 flex items-center justify-between">
            <span className="flex-1 text-center">{dbError}</span>
            <button onClick={() => setDbError(null)} className="p-1 hover:opacity-75 cursor-pointer" aria-label="Dismiss">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {authError && !isLoginModalOpen && (
          <div className="w-full bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 px-4 py-2 text-xs text-center font-medium border-b border-red-200 dark:border-red-900/50 flex items-center justify-between">
            <span className="flex-1 text-center">{authError}</span>
            <button onClick={() => setAuthError(null)} className="p-1 hover:opacity-75 cursor-pointer" aria-label="Dismiss">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Cook Well Sticky Top Page Bar */}
        <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-2.5 sm:gap-3 border-b border-border/70 bg-background/90 px-4 md:px-6 backdrop-blur-md">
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
            } size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors cursor-pointer -ml-1 shrink-0`}
            aria-label="Toggle Sidebar"
            title={sidebarOpen ? "Collapse sidebar" : "Open sidebar"}
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          {/* Back to Recipes Trigger (Add / Edit Recipe) */}
          {currentTab === "addRecipe" && (
            <button
              type="button"
              onClick={() => {
                setDraftRecipe(null);
                navigate("/", { replace: route.kind === "edit" });
              }}
              className="inline-flex size-9 items-center justify-center rounded-full border border-border text-foreground hover:bg-secondary transition-colors cursor-pointer -ml-1 md:ml-0 shrink-0"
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
                {/* Desktop Inline Search Pill */}
                <div className="relative hidden sm:block w-44 lg:w-72">
                  <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    aria-label="Search recipes and ingredients"
                    placeholder="Search recipes, ingredients..."
                    value={filters.searchQuery}
                    onChange={(e) => setFilters((prev) => ({ ...prev, searchQuery: e.target.value }))}
                    className="w-full h-9 pl-9 pr-8 rounded-full bg-secondary text-sm text-foreground placeholder:text-muted-foreground border border-transparent focus:border-border focus:bg-background focus:outline-none transition-all"
                  />
                  {filters.searchQuery && (
                    <button
                      type="button"
                      onClick={() => setFilters((prev) => ({ ...prev, searchQuery: "" }))}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer p-0.5"
                      aria-label="Clear search"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Grid / List View Switcher */}
                <div className="hidden sm:inline-flex items-center rounded-full border border-border bg-secondary/60 p-0.5">
                  <button
                    type="button"
                    onClick={() => setViewMode("grid")}
                    className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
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
                    onClick={() => setViewMode("list")}
                    className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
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
                onClick={() => {
                  setDraftRecipe(null);
                  navigate("/", { replace: true });
                }}
                className="h-9 px-3.5 sm:px-4 rounded-full border border-border text-xs sm:text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
              >
                Cancel
              </button>
            )}

            {/* Mobile Theme Toggle */}
            {!(isAdmin && currentTab === "addRecipe" && editingRecipe) && (
              <button
                type="button"
                onClick={() => setIsDarkMode(!isDarkMode)}
                className="md:hidden inline-flex size-9 items-center justify-center rounded-full border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                aria-label="Toggle dark mode"
              >
                {isDarkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            )}

            {/* Top Header Cancel / Save Changes (Edit Recipe Mode) */}
            {isAdmin && currentTab === "addRecipe" && editingRecipe && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDraftRecipe(null);
                    navigate("/", { replace: true });
                  }}
                  className="h-9 px-3.5 sm:px-4 rounded-full border border-border text-xs sm:text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  id="submit-form-btn-top"
                  type="submit"
                  form="recipe-edit-form"
                  disabled={isSavingRecipe}
                  className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 sm:px-5 rounded-full bg-foreground text-background hover:opacity-85 text-xs sm:text-sm font-medium transition-opacity disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {isSavingRecipe ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-primary" strokeWidth={2.5} />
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
                onClick={() => {
                  if (currentTab === "recipes") {
                    returnTargetRef.current = { scrollY: window.scrollY };
                  }
                  setDraftRecipe(null);
                  navigate("/add");
                }}
                aria-label="Add recipe"
                className="inline-flex items-center justify-center gap-1.5 h-9 w-9 sm:w-auto sm:px-4 rounded-full bg-foreground text-background hover:opacity-85 text-xs sm:text-sm font-medium transition-opacity cursor-pointer"
              >
                <Plus className="w-4 h-4 text-primary" strokeWidth={2.5} />
                <span className="hidden sm:inline">Add Recipe</span>
              </button>
            )}
          </div>
        </header>

        {/* Main Scrollable Content Area */}
        <main
          className={`flex-1 w-full max-w-7xl mx-auto px-4 md:px-6 pt-5 md:pb-12 ${
            isAdmin
              ? "pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))]"
              : "pb-[max(3rem,env(safe-area-inset-bottom,0px))]"
          }`}
        >
          <AnimatePresence mode="wait">
            {currentTab === "recipes" ? (
              <motion.div
                key="tab-recipes"
                ref={handleRecipesTabMount}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                className="space-y-6"
              >
                {/* Mobile Search Input */}
                <div className="sm:hidden relative">
                  <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    aria-label="Search recipes and ingredients"
                    placeholder="Search recipes, ingredients..."
                    value={filters.searchQuery}
                    onChange={(e) => setFilters((prev) => ({ ...prev, searchQuery: e.target.value }))}
                    className="w-full h-10 pl-10 pr-9 rounded-full bg-secondary text-base sm:text-sm text-foreground placeholder:text-muted-foreground border border-transparent focus:border-border focus:bg-background focus:outline-none"
                  />
                  {filters.searchQuery && (
                    <button
                      type="button"
                      onClick={() => setFilters((prev) => ({ ...prev, searchQuery: "" }))}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer p-1"
                      aria-label="Clear search"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Cook Well Filter Pills Rail */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap">
                    {/* Sort Pill */}
                    <button
                      type="button"
                      onClick={cycleSortOrder}
                      className="inline-flex items-center gap-1.5 h-9 sm:h-8 px-3.5 rounded-full border border-border bg-card hover:bg-secondary text-xs font-medium text-foreground shrink-0 transition-colors cursor-pointer"
                      title="Change sort order"
                    >
                      <ArrowUpDown className="w-3 h-3 text-muted-foreground" />
                      <span>
                        {sortOrder === "newest" ? "Newest" : sortOrder === "quickest" ? "Quickest" : "A–Z"}
                      </span>
                    </button>

                    {/* Meal Type Quick Pills with Category Colors */}
                    {MEAL_TYPE_CHIPS.map((type) => {
                      const selected = filters.mealType === type;
                      return (
                        <button
                          key={type}
                          type="button"
                          onClick={() =>
                            setFilters((prev) => ({
                              ...prev,
                              mealType: prev.mealType === type ? "All" : type,
                            }))
                          }
                          className={`h-9 sm:h-8 px-3.5 rounded-full text-xs font-semibold shrink-0 transition-all cursor-pointer ${getMealTypeButtonColor(
                            type,
                            selected
                          )}`}
                        >
                          {type}
                        </button>
                      );
                    })}

                    {/* More Filters (Cuisines) Pill */}
                    <button
                      type="button"
                      onClick={() => setShowMoreFilters((v) => !v)}
                      className={`inline-flex items-center gap-1.5 h-9 sm:h-8 px-3.5 rounded-full border text-xs font-medium shrink-0 transition-colors cursor-pointer ${
                        showMoreFilters || filters.cuisine !== "All"
                          ? "border-foreground bg-foreground text-background"
                          : "border-border bg-card text-foreground hover:bg-secondary"
                      }`}
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      <span>
                        {filters.cuisine !== "All" ? filters.cuisine : "More filters"}
                      </span>
                    </button>

                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={() => setFilters(INITIAL_FILTERS)}
                        className="h-9 sm:h-8 px-3 rounded-full text-xs font-medium text-muted-foreground hover:text-foreground shrink-0 cursor-pointer underline underline-offset-2"
                      >
                        Clear all
                      </button>
                    )}
                  </div>

                  {/* Expandable Cuisine Filter Row */}
                  <AnimatePresence>
                    {showMoreFilters && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.2 }}
                        className="overflow-hidden"
                      >
                        <div className="pt-2 pb-1 flex flex-wrap gap-1.5 border-t border-border/60">
                          {CUISINES.map((c) => {
                            const selected = filters.cuisine === c;
                            return (
                              <button
                                key={c}
                                type="button"
                                onClick={() => setFilters((prev) => ({ ...prev, cuisine: c }))}
                                className={`h-8 sm:h-7 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer ${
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
                      </motion.div>
                    )}
                  </AnimatePresence>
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
                        className="h-8 px-3.5 rounded-full border border-border bg-background hover:bg-secondary text-xs font-medium text-foreground transition-colors cursor-pointer"
                      >
                        All Recipes
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCollection(activeCollection.id)}
                        className="h-8 px-3 rounded-full border border-border bg-background hover:text-red-500 text-xs font-medium text-muted-foreground transition-colors flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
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
                        className="h-9 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 cursor-pointer"
                      >
                        Browse All Recipes
                      </button>
                    </div>
                  </div>
                ) : filteredRecipes.length === 0 ? (
                  <div className="py-20 text-center space-y-3 border border-dashed border-border rounded-2xl">
                    <p className="text-base font-medium text-foreground">
                      {activeCollection ? `No recipes in "${activeCollection.name}" yet` : "No recipes found"}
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
                          className="h-9 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 cursor-pointer"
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
                          className="h-9 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-primary" />
                          <span>Search Discover for &ldquo;{deferredSearchQuery.trim()}&rdquo;</span>
                        </button>
                      )}
                      {hasActiveFilters && (
                        <button
                          type="button"
                          onClick={() => setFilters(INITIAL_FILTERS)}
                          className="h-9 px-4 rounded-full border border-border text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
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
                          className="h-9 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 cursor-pointer"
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
                          >
                            <RecipeCard
                              recipe={recipe}
                              href={buildRecipePath(slug)}
                              viewMode={viewMode}
                              imagePriority={imagePriority}
                              isBookmarked={!!recipe.id && bookmarkedRecipeIds.has(recipe.id)}
                              isBookmarkMenuOpen={!!recipe.id && bookmarkMenu?.recipe.id === recipe.id}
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
                          className="h-9 px-5 rounded-full border border-border bg-card hover:bg-secondary text-xs font-medium text-foreground transition-colors cursor-pointer"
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
                            Looking for something new? Search Discover for &ldquo;{deferredSearchQuery.trim()}&rdquo;
                          </span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            ) : currentTab === "addRecipe" && isAdmin ? (
              <motion.div
                key="tab-addRecipe"
                ref={handleAddRecipeTabMount}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
              >
                {route.kind === "edit" && !editingRecipe && loadingRecipes ? (
                  <div className="py-16 flex justify-center">
                    <div className="w-5 h-5 border-2 border-border border-t-foreground rounded-full animate-spin" />
                  </div>
                ) : route.kind === "edit" && !editingRecipe && !loadingRecipes ? (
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
                        className="h-9 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 cursor-pointer"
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
                        onClose={() => {
                          setDraftRecipe(null);
                          navigate("/", { replace: true });
                        }}
                        onSave={async (recipe) => {
                          const wasEditing = Boolean(editingRecipe?.id);
                          const editedId = editingRecipe?.id;
                          const savedId = await handleSaveRecipe(recipe);
                          if (wasEditing) {
                            returnTargetRef.current = {
                              scrollY: returnTargetRef.current?.scrollY ?? 0,
                              recipeId: savedId || editedId,
                            };
                          } else {
                            returnTargetRef.current = {
                              scrollY: 0,
                              recipeId: savedId,
                            };
                          }
                          setDraftRecipe(null);
                          navigate("/", { replace: true });
                        }}
                        onBackgroundSave={async (recipe) => {
                          await handleSaveRecipe(recipe);
                        }}
                        editingRecipe={editingRecipe}
                        formId="recipe-edit-form"
                        onSavingChange={setIsSavingRecipe}
                        initialTab={route.kind === "builder" ? "builder" : "search"}
                        initialSearchQuery={route.kind === "add" ? route.initialQuery : undefined}
                        onConsumeInitialSearchQuery={() => navigate("/add", { replace: true })}
                      />
                    </Suspense>
                  </ViewErrorBoundary>
                )}
              </motion.div>
            ) : currentTab === "mealPlan" && isAdmin ? (
              <motion.div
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
              </motion.div>
            ) : (
              <motion.div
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
                    className="h-9 px-5 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 cursor-pointer"
                  >
                    Unlock Kitchen
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate("/", { replace: true })}
                    className="h-9 px-4 rounded-full border border-border text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
                  >
                    Browse Recipes
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </div>

      {/* Full-Page Editorial Recipe Detail View */}
      <RecipeModal
        isOpen={isDetailOpen}
        recipe={activeRecipe}
        isAdmin={isAdmin}
        isBookmarked={!!activeRecipe?.id && bookmarkedRecipeIds.has(activeRecipe.id)}
        isBookmarkMenuOpen={!!activeRecipe?.id && bookmarkMenu?.recipe.id === activeRecipe.id}
        isSuspended={Boolean(bookmarkMenu)}
        isCookingModeOpen={isCookingModeOpen}
        onCookingModeChange={(open) => {
          if (!activeRecipe) return;
          const slug = getSlugForRecipe(activeRecipe);
          const bgTab = route.kind === "recipe" ? route.backgroundTab : "recipes";
          if (open) {
            navigate(buildRecipePath(slug, true), { backgroundTab: bgTab });
          } else {
            goBackOr(buildRecipePath(slug, false));
          }
        }}
        recipePath={
          activeRecipe && activeRecipe.id
            ? buildRecipePath(getSlugForRecipe(activeRecipe))
            : undefined
        }
        shareUrl={
          activeRecipe && activeRecipe.id && typeof window !== "undefined"
            ? `${window.location.origin}${buildRecipePath(getSlugForRecipe(activeRecipe))}`
            : undefined
        }
        onBookmark={handleBookmarkRecipe}
        onClose={() => {
          if (ephemeralPreviewRecipe) {
            setEphemeralPreviewRecipe(null);
            return;
          }
          const fallback =
            route.kind === "recipe" && route.backgroundTab === "mealPlan" ? "/planner" : "/";
          goBackOr(fallback);
        }}
        onEdit={handleEditTrigger}
        onDelete={handleDeleteRecipe}
        onAddToCalendar={handleAddToCalendar}
      />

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
              className="inline-flex items-center justify-center w-9 h-9 rounded-full border border-border text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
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
              className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground cursor-pointer"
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
                  className="h-10 px-5 rounded-full bg-foreground text-background text-sm font-medium hover:opacity-85 transition-opacity cursor-pointer"
                >
                  Browse All Recipes
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Save to Collection Android-Style Dropdown (lazy-loaded on demand) */}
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
          className="md:hidden fixed bottom-0 left-0 right-0 bg-background/90 backdrop-blur-md border-t border-border px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] flex items-center justify-around z-40"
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
                  if (id === "addRecipe" || id === "recipes") setDraftRecipe(null);
                  navigate(path);
                }}
                className={`relative flex flex-col items-center gap-1 py-1.5 px-5 rounded-full transition-colors duration-200 cursor-pointer ${
                  active ? "text-foreground" : "text-muted-foreground"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="mobile-bottom-nav-pill"
                    transition={APPLE_SEGMENT_SPRING}
                    className="absolute inset-0 rounded-full bg-secondary/90 border border-border/60"
                    aria-hidden="true"
                  />
                )}
                <Icon className={`relative z-10 w-5 h-5 ${active ? "stroke-[2.2]" : "stroke-[1.7]"}`} />
                <span className="relative z-10 text-[11px] font-medium">{label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Admin & Data Control Modal */}
      <AnimatePresence>
        {isAdminPanelOpen && isAdmin && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => {
              setIsAdminPanelOpen(false);
              setAdminFeedback(null);
            }}
            className="fixed inset-0 bg-black/50 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
          >
            <motion.div
              ref={adminModalRef}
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
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-secondary text-foreground font-medium">
                        v{APP_VERSION}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      Manage database sync, JSON backups, and session settings.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setIsAdminPanelOpen(false);
                      setAdminFeedback(null);
                    }}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer shrink-0"
                    aria-label="Close admin panel"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {adminFeedback && (
                  <div className="p-3 rounded-xl bg-primary/15 border border-primary/30 text-xs text-foreground font-medium">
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
                    <span className="font-medium text-foreground">{recipes.length}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-muted-foreground">Build</span>
                    <span className="text-muted-foreground">{BUILD_ID}</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={handleExportRecipes}
                    className="w-full flex items-center justify-between p-3 rounded-xl border border-border bg-background hover:bg-secondary/60 transition-colors text-xs font-medium text-foreground cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <Download className="w-4 h-4 text-muted-foreground" />
                      <span>Export Recipes (JSON Backup)</span>
                    </span>
                    <span className="text-muted-foreground">Download</span>
                  </button>

                  <label className="w-full flex items-center justify-between p-3 rounded-xl border border-border bg-background hover:bg-secondary/60 transition-colors text-xs font-medium text-foreground cursor-pointer">
                    <span className="flex items-center gap-2.5">
                      <Upload className="w-4 h-4 text-muted-foreground" />
                      <span>Import Recipes (Backup JSON)</span>
                    </span>
                    <span className="text-muted-foreground">Upload</span>
                    <input type="file" accept=".json" onChange={handleImportRecipes} className="hidden" />
                  </label>

                  <button
                    type="button"
                    onClick={handleSyncLocalStorage}
                    disabled={isSyncingLocal}
                    className="w-full flex items-center justify-between p-3 rounded-xl border border-border bg-background hover:bg-secondary/60 transition-colors text-xs font-medium text-foreground cursor-pointer disabled:opacity-50"
                  >
                    <span className="flex items-center gap-2.5">
                      <RefreshCw className={`w-4 h-4 text-muted-foreground ${isSyncingLocal ? "animate-spin" : ""}`} />
                      <span>Sync Local Storage to Cloud</span>
                    </span>
                    <span className="text-muted-foreground">Recover</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleBackfillSlugs}
                    disabled={isBackfillingSlugs}
                    className="w-full flex items-center justify-between p-3 rounded-xl border border-border bg-background hover:bg-secondary/60 transition-colors text-xs font-medium text-foreground cursor-pointer disabled:opacity-50"
                  >
                    <span className="flex items-center gap-2.5">
                      <Link2 className={`w-4 h-4 text-muted-foreground ${isBackfillingSlugs ? "animate-pulse" : ""}`} />
                      <span>Backfill Permanent URL Slugs</span>
                    </span>
                    <span className="text-muted-foreground">
                      {isBackfillingSlugs ? "Saving..." : "Run"}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleRegenerateMeasurements}
                    disabled={isRegeneratingMeasurements}
                    className="w-full flex items-center justify-between p-3 rounded-xl border border-border bg-background hover:bg-secondary/60 transition-colors text-xs font-medium text-foreground cursor-pointer disabled:opacity-50"
                  >
                    <span className="flex items-center gap-2.5">
                      <Scale className={`w-4 h-4 text-muted-foreground ${isRegeneratingMeasurements ? "animate-pulse" : ""}`} />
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
                    onClick={handleLogout}
                    className="flex items-center gap-1.5 py-2 -my-1 text-xs text-red-600 dark:text-red-400 hover:underline cursor-pointer font-medium"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIsAdminPanelOpen(false);
                      setAdminFeedback(null);
                    }}
                    className="h-9 px-4 rounded-full bg-secondary hover:bg-secondary/80 text-xs font-medium text-foreground transition-colors cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Chef Sign In Modal */}
      <AnimatePresence>
        {isLoginModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => {
              setIsLoginModalOpen(false);
              setPasscode("");
              setAuthError(null);
            }}
            className="fixed inset-0 bg-black/50 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
          >
            <motion.div
              ref={loginModalRef}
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

                <form onSubmit={submitPasscode} className="space-y-4">
                  <div className="space-y-2">
                    <input
                      type="password"
                      value={passcode}
                      onChange={(e) => {
                        setPasscode(e.target.value);
                        if (authError) setAuthError(null);
                      }}
                      placeholder="Enter passcode..."
                      aria-invalid={Boolean(authError)}
                      className={`w-full h-11 px-4 rounded-xl border bg-background text-foreground text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-ring/20 ${
                        authError ? "border-red-400 dark:border-red-500/70" : "border-border"
                      }`}
                      autoFocus
                    />
                    {authError && (
                      <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400 px-1">
                        {authError}
                      </p>
                    )}
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsLoginModalOpen(false);
                        setPasscode("");
                        setAuthError(null);
                      }}
                      className="h-9 px-4 rounded-full text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="h-9 px-5 rounded-full bg-foreground text-background hover:opacity-85 transition-opacity text-xs font-medium cursor-pointer"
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
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <PWAInstallPopup />
      <OfflineIndicator hasBottomNav={isAdmin} />
    </div>
  );
}
