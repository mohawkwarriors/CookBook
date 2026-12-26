import TopRatedSearchCard from "./TopRatedSearchCard";
import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { m } from "motion/react";
import {
  Search,
  X,
  Loader2,
} from "lucide-react";
import { RecipeSearchMeta, SearchFocusMode, TopRatedRecipe } from "../types";
import { enrichRecipeMeasurements } from "../lib/ingredientMeasurements";

interface TopRatedSearchProps {
  initialQuery?: string;
  onConsumeInitialQuery?: () => void;
  existingRecipeUrls?: string[];
  existingRecipeTitles?: string[];
  onSelectRecipe: (recipe: TopRatedRecipe) => void;
  onQuickSave: (recipe: TopRatedRecipe) => Promise<void>;
}

const FOCUS_MODE_OPTIONS: Array<{ id: SearchFocusMode; label: string }> = [
  { id: "all", label: "All Styles" },
  { id: "authentic", label: "Authentic" },
  { id: "community", label: "Community" },
  { id: "quick", label: "Quick" },
];

const listContainerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.05,
      delayChildren: 0.04,
    },
  },
};

const cardVariants = {
  hidden: { opacity: 0, y: 14 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.3,
      ease: [0.22, 1, 0.36, 1],
    },
  },
};

const AUTO_RECOMMENDATIONS: TopRatedRecipe[] = ([
  {
    id: "auto-1",
    title: "Classic Smash Burger",
    description: "Crispy edged, juicy center smash burgers with a tangy special sauce.",
    cuisine: "American",
    mealType: "Main",
    cookingTime: 15,
    servings: 4,
    source: "Kenji's Food Lab",
    rating: "4.9",
    reviewCount: "2.5k",
    ingredients: [
      { name: "Ground Beef (80/20)", amount: 1, unit: "lb" },
      { name: "American Cheese", amount: 4, unit: "slices" },
      { name: "Hamburger Buns", amount: 4, unit: "" },
      { name: "Salt and Pepper", amount: 1, unit: "tsp" }
    ],
    instructions: [
      "Divide the beef into 4 equal, loose portions. Do not pack them tight.",
      "Preheat a cast iron skillet or griddle until very hot.",
      "Place beef loosely on skillet and smash down hard with a heavy spatula. Season generously.",
      "Cook for 2 minutes until deeply crusted, scrape, flip, add cheese, and cook for 1 more minute."
    ]
  },
  {
    id: "auto-2",
    title: "Crispy Roast Potatoes",
    description: "Glass-like crispy exterior with a fluffy interior, roasted with rosemary.",
    cuisine: "Other",
    mealType: "Side",
    cookingTime: 60,
    servings: 6,
    source: "Serious Eats",
    rating: "5.0",
    reviewCount: "4.1k",
    ingredients: [
      { name: "Russet Potatoes", amount: 3, unit: "lbs" },
      { name: "Baking Soda", amount: 0.5, unit: "tsp" },
      { name: "Extra Virgin Olive Oil", amount: 0.25, unit: "cup" },
      { name: "Fresh Rosemary", amount: 2, unit: "sprigs" }
    ],
    instructions: [
      "Peel and chunk potatoes. Boil in salted water with baking soda until edges begin to soften (about 10 mins).",
      "Drain and aggressively toss in the pot to create a starchy paste on the exterior.",
      "Toss with olive oil, spread on a baking sheet, and roast at 450°F (230°C) for 45-50 mins, flipping once."
    ]
  },
  {
    id: "auto-3",
    title: "Classic Cacio e Pepe",
    description: "The iconic Roman pasta emulsifying sharp Pecorino Romano and toasted black pepper into a glossy sauce.",
    cuisine: "Italian",
    mealType: "Main",
    cookingTime: 20,
    servings: 2,
    source: "Traditional Roman",
    rating: "4.9",
    reviewCount: "1.8k",
    ingredients: [
      { name: "Tonnarelli or Spaghetti", amount: 0.5, unit: "lb" },
      { name: "Pecorino Romano, finely grated", amount: 1.5, unit: "cups" },
      { name: "Whole Black Peppercorns, coarsely cracked", amount: 2, unit: "tsp" },
      { name: "Unsalted Butter", amount: 1, unit: "tbsp" }
    ],
    instructions: [
      "Toast cracked black pepper in a wide dry skillet over medium heat until fragrant, about 1 minute.",
      "Cook pasta in lightly salted boiling water until 1 minute shy of al dente, reserving 1 cup of starchy pasta water.",
      "Whisk grated Pecorino with a splash of warm pasta water until it forms a smooth, thick paste.",
      "Off the heat, toss pasta with toasted pepper, butter, and cheese paste, adding pasta water a splash at a time until silky."
    ]
  },
  {
    id: "auto-4",
    title: "Miso Glazed Salmon",
    description: "Sweet, savory, and flaky salmon ready in under 15 minutes.",
    cuisine: "Japanese",
    mealType: "Main",
    cookingTime: 15,
    servings: 2,
    source: "Chef's Table",
    rating: "4.7",
    reviewCount: "850",
    ingredients: [
      { name: "Salmon Fillets", amount: 2, unit: "" },
      { name: "White Miso Paste", amount: 2, unit: "tbsp" },
      { name: "Mirin", amount: 1, unit: "tbsp" },
      { name: "Soy Sauce", amount: 1, unit: "tsp" }
    ],
    instructions: [
      "Whisk together miso, mirin, and soy sauce to form a glaze.",
      "Brush the glaze over the salmon fillets and let marinate for 10 minutes if possible.",
      "Broil the salmon on high for 6-8 minutes until the glaze is caramelized and fish is cooked."
    ]
  },
  {
    id: "auto-5",
    title: "Classic Margherita Pizza",
    description: "Simple, fresh, and perfectly balanced Neapolitan style pizza.",
    cuisine: "Italian",
    mealType: "Main",
    cookingTime: 12,
    servings: 2,
    source: "Pizzeria Napoli",
    rating: "4.9",
    reviewCount: "5.5k",
    ingredients: [
      { name: "Pizza Dough", amount: 1, unit: "ball" },
      { name: "San Marzano Tomatoes (crushed)", amount: 0.5, unit: "cup" },
      { name: "Fresh Mozzarella", amount: 4, unit: "oz" },
      { name: "Fresh Basil", amount: 4, unit: "leaves" }
    ],
    instructions: [
      "Stretch the dough out thin on a floured surface.",
      "Spread a thin layer of crushed tomatoes, leaving a crust border.",
      "Tear the mozzarella into small pieces and distribute evenly.",
      "Bake in a blazing hot oven (500°F+) for 8-10 minutes. Top with fresh basil immediately after baking."
    ]
  },
  {
    id: "auto-6",
    title: "French Onion Soup",
    description: "Rich beef broth with caramelized onions and a gruyere cheese crust.",
    cuisine: "French",
    mealType: "Starter",
    cookingTime: 90,
    servings: 4,
    source: "Bistro Classic",
    rating: "4.8",
    reviewCount: "3.2k",
    ingredients: [
      { name: "Yellow Onions", amount: 5, unit: "large" },
      { name: "Beef Broth", amount: 6, unit: "cups" },
      { name: "Baguette Slices", amount: 4, unit: "" },
      { name: "Gruyere Cheese", amount: 1.5, unit: "cups" }
    ],
    instructions: [
      "Thinly slice all onions and cook over low heat with butter for 45-60 mins until deeply caramelized.",
      "Add beef broth, bring to a simmer, and cook for 20 more minutes.",
      "Ladle soup into oven-safe bowls, top with a toasted baguette slice and a mound of grated gruyere.",
      "Broil until the cheese is melted, bubbly, and browned."
    ]
  }
] as TopRatedRecipe[]).map((r) => enrichRecipeMeasurements(r).recipe);

interface CachedSearchEntry {
  recipes: TopRatedRecipe[];
  suggestedVariants: string[];
  searchMeta: RecipeSearchMeta | null;
  hasMoreResults: boolean;
  cachedAt: number;
}

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX_ENTRIES = 25;

function normalizeUrlKey(raw?: string): string {
  if (!raw) return "";
  try {
    const parsed = new URL(raw.trim());
    return `${parsed.hostname.replace(/^www\./, "").toLowerCase()}${parsed.pathname.replace(/\/+$/, "").toLowerCase()}`;
  } catch {
    return raw.trim().toLowerCase().replace(/\/+$/, "");
  }
}

function normalizeTitleKey(raw?: string): string {
  return (raw || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function hasRecipeDetails(recipe: TopRatedRecipe): boolean {
  return (
    Array.isArray(recipe.ingredients) &&
    recipe.ingredients.length > 0 &&
    Array.isArray(recipe.instructions) &&
    recipe.instructions.length > 0
  );
}

function formatSearchTransparencyLabel(meta: RecipeSearchMeta | null): string {
  if (!meta) return "Curated picks";
  const secStr =
    typeof meta.durationMs === "number" && meta.durationMs > 0
      ? ` · ${(meta.durationMs / 1000).toFixed(1)}s`
      : "";
  if (meta.sourcesConsulted > 0) {
    return `${meta.sourcesConsulted} sources vetted${meta.communityInsightsUsed ? " · Web & Reddit" : ""}${secStr}`;
  }
  if (meta.strategy === "gemini-grounded") return `Web grounded${secStr}`;
  return `Curated by authenticity${secStr}`;
}

export default function TopRatedSearch({
  initialQuery,
  onConsumeInitialQuery,
  existingRecipeUrls,
  existingRecipeTitles,
  onSelectRecipe,
  onQuickSave,
}: TopRatedSearchProps) {
  const [query, setQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [focusMode, setFocusMode] = useState<SearchFocusMode>("all");
  const [isSearching, setIsSearching] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Start with 5 random items on mount
  const [recipes, setRecipes] = useState<TopRatedRecipe[]>(() => {
    return [...AUTO_RECOMMENDATIONS].sort(() => 0.5 - Math.random()).slice(0, 5);
  });
  const [suggestedVariants, setSuggestedVariants] = useState<string[]>([]);
  const [searchMeta, setSearchMeta] = useState<RecipeSearchMeta | null>(null);

  const [hasSearched, setHasSearched] = useState(false);
  const [hasMoreResults, setHasMoreResults] = useState(true);
  const [searchSessionId, setSearchSessionId] = useState(0);
  const [expandedRecipeIds, setExpandedRecipeIds] = useState<Set<string>>(() => new Set());
  const [savingRecipeId, setSavingRecipeId] = useState<string | null>(null);
  const [savedRecipeIds, setSavedRecipeIds] = useState<Set<string>>(() => new Set());
  const [saveErrorById, setSaveErrorById] = useState<Record<string, string>>({});
  const [loadingDetailsIds, setLoadingDetailsIds] = useState<Set<string>>(() => new Set());
  const [customizingRecipeId, setCustomizingRecipeId] = useState<string | null>(null);
  const [detailsErrorById, setDetailsErrorById] = useState<Record<string, string>>({});

  const searchAbortRef = useRef<AbortController | null>(null);
  const searchCacheRef = useRef<Map<string, CachedSearchEntry>>(new Map());
  const hydratingPromisesRef = useRef<Map<string, Promise<TopRatedRecipe>>>(new Map());
  const detailsControllersRef = useRef<Map<string, AbortController>>(new Map());
  const sessionIdRef = useRef(0);
  const recipesRef = useRef<TopRatedRecipe[]>(recipes);
  recipesRef.current = recipes;
  const activeQueryRef = useRef(activeQuery);
  activeQueryRef.current = activeQuery;
  const focusModeRef = useRef(focusMode);
  focusModeRef.current = focusMode;
  const onConsumeInitialQueryRef = useRef(onConsumeInitialQuery);
  onConsumeInitialQueryRef.current = onConsumeInitialQuery;
  const lastConsumedInitialQueryRef = useRef<string | null>(null);

  const existingUrlSet = useMemo(() => {
    const set = new Set<string>();
    for (const u of existingRecipeUrls || []) {
      const k = normalizeUrlKey(u);
      if (k) set.add(k);
    }
    return set;
  }, [existingRecipeUrls]);

  const existingTitleSet = useMemo(() => {
    const set = new Set<string>();
    for (const t of existingRecipeTitles || []) {
      const k = normalizeTitleKey(t);
      if (k) set.add(k);
    }
    return set;
  }, [existingRecipeTitles]);

  const abortAllDetailRequests = useCallback(() => {
    detailsControllersRef.current.forEach((ctrl) => ctrl.abort());
    detailsControllersRef.current.clear();
    hydratingPromisesRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
      lastConsumedInitialQueryRef.current = null;
      abortAllDetailRequests();
    };
  }, [abortAllDetailRequests]);

  const initialQueryRef = useRef(initialQuery);
  initialQueryRef.current = initialQuery;

  const cancelActiveSearch = useCallback(() => {
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    setIsSearching(false);
    setIsLoadingMore(false);
  }, []);

  const resetToRecommendations = useCallback(() => {
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    sessionIdRef.current += 1;
    abortAllDetailRequests();
    setIsSearching(false);
    setIsLoadingMore(false);
    setHasSearched(false);
    setHasMoreResults(true);
    setActiveQuery("");
    setError(null);
    setSuggestedVariants([]);
    setSearchMeta(null);
    setExpandedRecipeIds(new Set());
    setLoadingDetailsIds(new Set());
    setCustomizingRecipeId(null);
    setDetailsErrorById({});
    setSaveErrorById({});
    setSearchSessionId((n) => n + 1);
    setRecipes([...AUTO_RECOMMENDATIONS].sort(() => 0.5 - Math.random()).slice(0, 5));
    if (initialQueryRef.current?.trim()) {
      onConsumeInitialQueryRef.current?.();
    }
  }, [abortAllDetailRequests]);

  const ensureRecipeDetails = useCallback(
    async (recipe: TopRatedRecipe, recipeId: string, index: number): Promise<TopRatedRecipe> => {
      if (hasRecipeDetails(recipe)) {
        return recipe;
      }

      const existing = hydratingPromisesRef.current.get(recipeId);
      if (existing) {
        return existing;
      }

      const startSession = sessionIdRef.current;
      setLoadingDetailsIds((prev) => {
        const next = new Set(prev);
        next.add(recipeId);
        return next;
      });
      setDetailsErrorById((prev) => {
        if (!prev[recipeId]) return prev;
        const next = { ...prev };
        delete next[recipeId];
        return next;
      });

      const controller = new AbortController();
      detailsControllersRef.current.set(recipeId, controller);

      const promise = (async (): Promise<TopRatedRecipe> => {
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, 25_000);
        try {
          const res = await fetch("/api/fetch-recipe-details", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: recipe.title,
              source: recipe.source,
              sourceUrl: recipe.sourceUrl,
              description: recipe.description,
              cuisine: recipe.cuisine,
              mealType: recipe.mealType,
              cookingTime: recipe.cookingTime,
              servings: recipe.servings,
              keyTechnique: recipe.keyTechnique,
              styleVariant: recipe.styleVariant,
            }),
            signal: controller.signal,
          });

          if (controller.signal.aborted && !timedOut) {
            throw new DOMException("Aborted", "AbortError");
          }

          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || `Could not load full recipe details (${res.status})`);
          }

          const details = await res.json();
          const hydrated: TopRatedRecipe = {
            ...recipe,
            ingredients:
              Array.isArray(details.ingredients) && details.ingredients.length > 0
                ? details.ingredients
                : recipe.ingredients,
            instructions:
              Array.isArray(details.instructions) && details.instructions.length > 0
                ? details.instructions
                : recipe.instructions,
            ...(details.defaultUnitSystem === "grams" || details.defaultUnitSystem === "volume"
              ? { defaultUnitSystem: details.defaultUnitSystem }
              : {}),
            ...(typeof details.cookingTime === "number" && details.cookingTime > 0
              ? { cookingTime: details.cookingTime }
              : {}),
            ...(typeof details.servings === "number" && details.servings > 0
              ? { servings: details.servings }
              : {}),
            ...(typeof details.notes === "string" && details.notes.trim()
              ? { notes: details.notes.trim() }
              : {}),
            ...(details.nutrition && typeof details.nutrition === "object"
              ? { nutrition: details.nutrition }
              : {}),
            ...(typeof details.imageUrl === "string" && details.imageUrl.trim()
              ? { imageUrl: details.imageUrl.trim() }
              : {}),
            ...(details.detailSource === "web-extracted" ||
            details.detailSource === "page-extracted" ||
            details.detailSource === "gemini-curated"
              ? { detailSource: details.detailSource }
              : {}),
          };

          if (sessionIdRef.current === startSession) {
            setRecipes((prev) => {
              const updated = prev.map((r, i) =>
                i === index && r.title === recipe.title ? hydrated : r
              );
              const qKey = activeQueryRef.current.trim().toLowerCase();
              if (qKey) {
                const fullCacheKey = `${qKey}|${focusModeRef.current}`;
                const cached = searchCacheRef.current.get(fullCacheKey);
                if (cached) {
                  searchCacheRef.current.set(fullCacheKey, { ...cached, recipes: updated });
                }
              }
              return updated;
            });
          }

          return hydrated;
        } catch (err: any) {
          if (err?.name === "AbortError" && !timedOut) {
            throw err;
          }
          const message =
            timedOut
              ? "Loading full recipe details timed out. Please try again."
              : err?.message || "Could not load full ingredients and steps.";
          if (sessionIdRef.current === startSession) {
            setDetailsErrorById((prev) => ({ ...prev, [recipeId]: message }));
          }
          throw new Error(message);
        } finally {
          clearTimeout(timer);
          if (detailsControllersRef.current.get(recipeId) === controller) {
            detailsControllersRef.current.delete(recipeId);
          }
          hydratingPromisesRef.current.delete(recipeId);
          if (sessionIdRef.current === startSession) {
            setLoadingDetailsIds((prev) => {
              if (!prev.has(recipeId)) return prev;
              const next = new Set(prev);
              next.delete(recipeId);
              return next;
            });
          }
        }
      })();

      hydratingPromisesRef.current.set(recipeId, promise);
      return promise;
    },
    []
  );

  const toggleExpandRecipe = (recipe: TopRatedRecipe, recipeId: string, index: number) => {
    const isCurrentlyExpanded = expandedRecipeIds.has(recipeId);
    setExpandedRecipeIds((prev) => {
      const next = new Set(prev);
      if (next.has(recipeId)) {
        next.delete(recipeId);
      } else {
        next.add(recipeId);
      }
      return next;
    });
    if (!isCurrentlyExpanded && !hasRecipeDetails(recipe)) {
      void ensureRecipeDetails(recipe, recipeId, index).catch(() => {});
    }
  };

  const handleSearch = useCallback(
    async (
      searchQueryText?: string,
      isLoadMore = false,
      overrideMode?: SearchFocusMode,
      fromInitialHandoff = false
    ) => {
      const rawTarget = isLoadMore
        ? activeQuery || query
        : searchQueryText ?? query;
      const textToSearch = rawTarget.trim();
      const effectiveMode = overrideMode ?? focusMode;

      if (!textToSearch) {
        if (hasSearched) {
          resetToRecommendations();
        }
        return;
      }

      if (searchQueryText !== undefined) {
        setQuery(searchQueryText);
      }

      const cacheKey = `${textToSearch.toLowerCase()}|${effectiveMode}`;
      if (!isLoadMore) {
        const cached = searchCacheRef.current.get(cacheKey);
        if (cached && Date.now() - cached.cachedAt < SEARCH_CACHE_TTL_MS) {
          searchAbortRef.current?.abort();
          searchAbortRef.current = null;
          sessionIdRef.current += 1;
          abortAllDetailRequests();
          setIsSearching(false);
          setIsLoadingMore(false);
          setError(null);
          setHasSearched(true);
          setActiveQuery(textToSearch);
          setExpandedRecipeIds(new Set());
          setLoadingDetailsIds(new Set());
          setCustomizingRecipeId(null);
          setDetailsErrorById({});
          setSaveErrorById({});
          setSearchSessionId((n) => n + 1);
          setRecipes(cached.recipes);
          setSuggestedVariants(cached.suggestedVariants);
          setSearchMeta(cached.searchMeta);
          setHasMoreResults(cached.hasMoreResults);
          if (fromInitialHandoff) {
            onConsumeInitialQueryRef.current?.();
          }
          return;
        }
      }

      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      let timedOut = false;
      const clientTimeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 18_000);

      const currentRecipesSnapshot = recipesRef.current;
      const currentOffset = isLoadMore ? currentRecipesSnapshot.length : 0;
      const excludeTitles = isLoadMore
        ? currentRecipesSnapshot.map((r) => r.title).filter(Boolean).slice(0, 30)
        : undefined;
      const excludeUrls = isLoadMore
        ? currentRecipesSnapshot
            .map((r) => r.sourceUrl)
            .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
            .slice(0, 30)
        : undefined;

      if (isLoadMore) {
        setIsLoadingMore(true);
      } else {
        sessionIdRef.current += 1;
        abortAllDetailRequests();
        setIsSearching(true);
        setExpandedRecipeIds(new Set());
        setLoadingDetailsIds(new Set());
        setCustomizingRecipeId(null);
        setDetailsErrorById({});
        setSaveErrorById({});
        setSearchSessionId((n) => n + 1);
        if (textToSearch.toLowerCase() !== activeQuery.toLowerCase()) {
          setSuggestedVariants([]);
        }
        setActiveQuery(textToSearch);
      }
      setError(null);
      setHasSearched(true);

      try {
        const res = await fetch("/api/search-top-recipes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: textToSearch,
            offset: currentOffset,
            mode: effectiveMode,
            ...(excludeTitles && excludeTitles.length > 0 ? { excludeTitles } : {}),
            ...(excludeUrls && excludeUrls.length > 0 ? { excludeUrls } : {}),
          }),
          signal: controller.signal,
        });

        if (controller.signal.aborted || searchAbortRef.current !== controller) return;

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          let rawErr = errData.error || `Server responded with error ${res.status}`;
          if (typeof rawErr === "string" && rawErr.trim().startsWith("{")) {
            try {
              const parsed = JSON.parse(rawErr);
              rawErr = parsed.error?.message || parsed.message || rawErr;
            } catch {}
          }
          throw new Error(rawErr);
        }

        const data = await res.json();
        if (controller.signal.aborted || searchAbortRef.current !== controller) return;

        const nextRecipes: TopRatedRecipe[] = Array.isArray(data.recipes) ? data.recipes : [];
        const nextVariants: string[] = Array.isArray(data.suggestedVariants)
          ? data.suggestedVariants
          : [];
        const nextMeta: RecipeSearchMeta | null = data.searchMeta || null;
        const nextHasMore = nextRecipes.length > 0;

        if (isLoadMore) {
          // Functional updater preserves any recipe details hydrated while Load More was in flight
          setRecipes((prev) => {
            const combined = [...prev, ...nextRecipes];
            if (searchCacheRef.current.has(cacheKey)) {
              const existingCache = searchCacheRef.current.get(cacheKey)!;
              searchCacheRef.current.set(cacheKey, {
                ...existingCache,
                recipes: combined,
                hasMoreResults: nextHasMore,
                cachedAt: Date.now(),
              });
            }
            return combined;
          });
          setHasMoreResults(nextHasMore);
        } else {
          setRecipes(nextRecipes);
          setHasMoreResults(nextHasMore);
          if (nextRecipes.length > 0) {
            if (searchCacheRef.current.size >= SEARCH_CACHE_MAX_ENTRIES) {
              const oldestKey = searchCacheRef.current.keys().next().value;
              if (oldestKey !== undefined) {
                searchCacheRef.current.delete(oldestKey);
              }
            }
            searchCacheRef.current.set(cacheKey, {
              recipes: nextRecipes,
              suggestedVariants: nextVariants,
              searchMeta: nextMeta,
              hasMoreResults: nextHasMore,
              cachedAt: Date.now(),
            });
          }
        }

        if (nextVariants.length > 0) {
          setSuggestedVariants(nextVariants);
        }
        if (nextMeta) {
          setSearchMeta(nextMeta);
        }

        if (fromInitialHandoff) {
          onConsumeInitialQueryRef.current?.();
        }
      } catch (err: any) {
        if ((controller.signal.aborted || err?.name === "AbortError") && !timedOut) {
          return;
        }
        console.error("Top recipe search error:", err);
        let message = timedOut
          ? "Search took too long to respond. Please try again."
          : err.message || "Failed to search recipes. Please try again.";
        if (message.includes("503") || message.includes("high demand") || message.includes("UNAVAILABLE")) {
          message = "The recipe search service is temporarily experiencing high traffic. Please try again in a few moments.";
        } else if (message.includes("429") || message.includes("quota") || message.includes("RESOURCE_EXHAUSTED")) {
          message = "Temporary rate limit reached. Please wait a moment and try again.";
        }
        setError(message);
        if (fromInitialHandoff) {
          onConsumeInitialQueryRef.current?.();
        }
      } finally {
        clearTimeout(clientTimeoutId);
        if (searchAbortRef.current === controller) {
          setIsSearching(false);
          setIsLoadingMore(false);
        }
      }
    },
    [activeQuery, focusMode, hasSearched, query, resetToRecommendations, abortAllDetailRequests]
  );

  useEffect(() => {
    const trimmed = (initialQuery || "").trim();
    if (!trimmed) return;
    if (lastConsumedInitialQueryRef.current === trimmed) return;
    lastConsumedInitialQueryRef.current = trimmed;
    setQuery(trimmed);
    void handleSearch(trimmed, false, focusMode, true);
  }, [initialQuery, focusMode, handleSearch]);

  const handleQuickSave = async (recipe: TopRatedRecipe, overrideId: string, index: number) => {
    const startSession = sessionIdRef.current;
    setSavingRecipeId(overrideId);
    setSaveErrorById((prev) => {
      if (!prev[overrideId]) return prev;
      const next = { ...prev };
      delete next[overrideId];
      return next;
    });
    try {
      const fullRecipe = await ensureRecipeDetails(recipe, overrideId, index);
      if (sessionIdRef.current !== startSession) return;
      await onQuickSave(fullRecipe);
      if (sessionIdRef.current === startSession) {
        setSavedRecipeIds((prev) => {
          const next = new Set(prev);
          next.add(overrideId);
          return next;
        });
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      console.error("Quick save failed:", err);
      if (sessionIdRef.current === startSession) {
        setSaveErrorById((prev) => ({
          ...prev,
          [overrideId]: err?.message || "Failed to save recipe. Please try again.",
        }));
      }
    } finally {
      setSavingRecipeId((curr) => (curr === overrideId ? null : curr));
    }
  };

  const handleCustomize = async (recipe: TopRatedRecipe, recipeId: string, index: number) => {
    if (hasRecipeDetails(recipe)) {
      onSelectRecipe(recipe);
      return;
    }
    const startSession = sessionIdRef.current;
    setCustomizingRecipeId(recipeId);
    try {
      const fullRecipe = await ensureRecipeDetails(recipe, recipeId, index);
      if (sessionIdRef.current === startSession) {
        onSelectRecipe(fullRecipe);
      }
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        console.error("Customize load failed:", err);
      }
    } finally {
      setCustomizingRecipeId((curr) => (curr === recipeId ? null : curr));
    }
  };

  return (
    <div className="w-full max-w-3xl mx-auto space-y-4">
      {/* Search Bar */}
      <div className="space-y-2.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSearch();
          }}
          className="flex gap-2"
        >
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-muted-foreground absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              id="top-recipe-search-input"
              type="text"
              aria-label="Search any dish"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (e.target.value === "") {
                  resetToRecommendations();
                }
              }}
              placeholder="Search any dish (e.g. Irani Chai, Smash Burger, Tahdig)..."
              disabled={isSearching}
              className="w-full h-11 pl-11 pr-11 bg-card text-foreground border border-border rounded-full focus:outline-none focus:ring-2 focus:ring-ring/20 text-base [@media(hover:hover)_and_(pointer:fine)]:text-sm placeholder:text-muted-foreground"
            />
            {query && !isSearching && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  resetToRecommendations();
                }}
                className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label="Clear query"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {isSearching ? (
            <button
              type="button"
              onClick={cancelActiveSearch}
              className="h-11 px-4 sm:px-5 rounded-full border border-border bg-card hover:bg-secondary text-foreground text-sm font-medium flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
              aria-label="Cancel search"
            >
              <X className="w-4 h-4" />
              <span>Cancel</span>
            </button>
          ) : (
            <button
              id="find-top-recipes-btn"
              type="submit"
              disabled={!query.trim()}
              className="h-11 px-5 bg-foreground text-background rounded-full hover:opacity-85 transition-opacity flex items-center justify-center gap-2 text-sm font-medium disabled:opacity-40 shrink-0 cursor-pointer"
              aria-label="Search recipes"
            >
              <Search className="w-4 h-4" />
              <span className="hidden sm:inline">Search</span>
            </button>
          )}
        </form>

        {/* Focus Filter Pills (>=44px on touch) */}
        <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Search style filter">
          {FOCUS_MODE_OPTIONS.map((opt) => {
            const active = focusMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={isSearching}
                aria-pressed={active}
                onClick={() => {
                  if (opt.id === focusMode) return;
                  setFocusMode(opt.id);
                  if (hasSearched && activeQuery) {
                    handleSearch(activeQuery, false, opt.id);
                  }
                }}
                className={`min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-8 px-3.5 rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  active
                    ? "bg-foreground text-background"
                    : "bg-secondary/70 text-muted-foreground hover:text-foreground border border-border/60"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Loading State */}
      {isSearching && (
        <div className="py-12 text-center rounded-2xl bg-secondary/40 border border-border space-y-3 px-4">
          <Loader2 className="w-5 h-5 animate-spin text-foreground mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">
              Searching global culinary sources...
            </p>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              Vetting regional blogs, trusted test kitchens, chef videos, and home-cook discussions for authentic results.
            </p>
          </div>
          <button
            type="button"
            onClick={cancelActiveSearch}
            className="h-10 px-4 rounded-full border border-border bg-card hover:bg-secondary text-xs font-medium text-foreground transition-colors cursor-pointer"
          >
            Cancel Search
          </button>
        </div>
      )}

      {/* Error Message */}
      {error && !isSearching && (
        <div
          role="alert"
          className="p-4 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-400 text-xs rounded-2xl border border-red-200 dark:border-red-900/50 flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => handleSearch(activeQuery || query)}
            className="min-h-11 px-3 text-xs font-semibold underline hover:no-underline cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Results List */}
      {!isSearching && recipes.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground truncate pr-2">
              {hasSearched ? `Results for "${activeQuery || query}"` : "Curated Recommendations"}
            </span>
            <div className="flex items-center gap-3 shrink-0">
              {expandedRecipeIds.size > 1 && (
                <button
                  type="button"
                  onClick={() => setExpandedRecipeIds(new Set())}
                  className="text-xs font-medium text-foreground underline underline-offset-2 hover:no-underline cursor-pointer py-1"
                >
                  Collapse all ({expandedRecipeIds.size})
                </button>
              )}
              <span>
                {hasSearched ? formatSearchTransparencyLabel(searchMeta) : "Ranked by rating"}
              </span>
            </div>
          </div>

          {hasSearched && suggestedVariants.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-muted-foreground mr-1">
                Explore styles:
              </span>
              {suggestedVariants.map((variant) => (
                <button
                  key={variant}
                  type="button"
                  disabled={isSearching}
                  onClick={() => handleSearch(variant, false, focusMode)}
                  className="min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-7 px-3 rounded-full border border-border bg-secondary/70 hover:bg-foreground hover:text-background text-xs font-medium text-foreground transition-colors cursor-pointer disabled:opacity-50"
                >
                  {variant}
                </button>
              ))}
            </div>
          )}

          <m.div
            key={`results-${searchSessionId}`}
            variants={listContainerVariants}
            initial="hidden"
            animate="visible"
            className="space-y-3"
          >
            {recipes.map((recipe, index) => {
              const recipeId = `${hasSearched ? "search" : "auto"}-${index}-${recipe.title || recipe.id || index}`;
              const isExpanded = expandedRecipeIds.has(recipeId);
              const isSavingThis = savingRecipeId === recipeId;
              const matchesExistingUrl = Boolean(
                recipe.sourceUrl && existingUrlSet.has(normalizeUrlKey(recipe.sourceUrl))
              );
              const matchesExistingTitle = Boolean(
                recipe.title && existingTitleSet.has(normalizeTitleKey(recipe.title))
              );
              const isInCookbook = matchesExistingUrl || matchesExistingTitle;
              const isSavedThis = savedRecipeIds.has(recipeId) || isInCookbook;
              const savedLabel = savedRecipeIds.has(recipeId) ? "Saved" : "In Cookbook";
              const isLoadingDetails = loadingDetailsIds.has(recipeId);
              const isCustomizingThis = customizingRecipeId === recipeId;
              const detailsError = detailsErrorById[recipeId] || null;
              const saveError = saveErrorById[recipeId] || null;

              return (
                <m.div key={recipeId} variants={cardVariants}>
                  <TopRatedSearchCard
                    recipe={recipe}
                    index={index}
                    isExpanded={isExpanded}
                    isSavingThis={isSavingThis}
                    isSavedThis={isSavedThis}
                    savedLabel={savedLabel}
                    isLoadingDetails={isLoadingDetails}
                    isCustomizingThis={isCustomizingThis}
                    detailsError={detailsError}
                    saveError={saveError}
                    onExpand={() => toggleExpandRecipe(recipe, recipeId, index)}
                    onSelect={() => void handleCustomize(recipe, recipeId, index)}
                    onQuickSave={() => void handleQuickSave(recipe, recipeId, index)}
                    onRetryDetails={() => void ensureRecipeDetails(recipe, recipeId, index).catch(() => {})}
                  />
                </m.div>
              );
            })}
          </m.div>

          {hasSearched && recipes.length > 0 && !error && (
            <div className="pt-2 flex justify-center">
              {hasMoreResults ? (
                <button
                  type="button"
                  onClick={() => handleSearch(activeQuery || query, true)}
                  disabled={isLoadingMore}
                  className="h-11 px-6 rounded-full border border-border bg-card hover:bg-secondary text-xs font-medium text-foreground transition-colors flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {isLoadingMore ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Loading more...</span>
                    </>
                  ) : (
                    <span>Show more</span>
                  )}
                </button>
              ) : (
                <p className="text-xs text-muted-foreground">
                  You&apos;ve reached the end of curated results for this search.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* No Results State */}
      {!isSearching && hasSearched && recipes.length === 0 && !error && (
        <div className="text-center py-10 bg-secondary/40 rounded-2xl border border-border p-6 space-y-3">
          <p className="text-sm font-medium text-foreground">
            No recipes found for &ldquo;{activeQuery || query}&rdquo;
          </p>
          <p className="text-xs text-muted-foreground max-w-sm mx-auto">
            {focusMode !== "all"
              ? "Try switching back to All Styles or broadening your dish keywords."
              : "Try a simpler dish keyword like \"Irani Chai\", \"Biryani\", or \"Roast Potatoes\"."}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {focusMode !== "all" && (
              <button
                type="button"
                onClick={() => {
                  setFocusMode("all");
                  handleSearch(activeQuery || query, false, "all");
                }}
                className="h-11 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 cursor-pointer"
              >
                Try All Styles
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSearch(activeQuery || query, false, focusMode)}
              className="h-11 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-4 rounded-full border border-border bg-card text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
            >
              Retry
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
