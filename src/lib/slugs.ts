import { Recipe, RecipeCollection } from "../types";

const MAX_SLUG_LENGTH = 80;

/**
 * Converts a recipe or collection title into a clean, URL-safe lowercase slug.
 * Strips diacritics (e.g. "Crème Brûlée" -> "creme-brulee") and normalizes punctuation.
 */
export function slugifyTitle(title: string): string {
  const normalized = (title || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, "");

  return normalized || "recipe";
}

function buildRecipeSlugMapByRef(recipes: Recipe[]): Map<Recipe, string> {
  const byRef = new Map<Recipe, string>();
  const claimed = new Set<string>();

  for (const r of recipes) {
    if (typeof r.slug === "string" && r.slug.trim()) {
      const s = r.slug.trim().toLowerCase();
      byRef.set(r, s);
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
    if (byRef.has(r)) continue;
    const base = slugifyTitle(r.title);
    if (!claimed.has(base)) {
      byRef.set(r, base);
      claimed.add(base);
    } else {
      let suffix = 2;
      while (claimed.has(`${base}-${suffix}`)) {
        suffix += 1;
      }
      const candidate = `${base}-${suffix}`;
      byRef.set(r, candidate);
      claimed.add(candidate);
    }
  }

  return byRef;
}

/**
 * Builds an O(N) collision-free map of `recipe.id -> canonical slug` across the
 * full recipe list, reserving stored slugs, `previousSlugs`, and earlier computed
 * fallback slugs so UI links and `findRecipeBySlugOrId` always agree.
 */
export function buildRecipeSlugMap(recipes: Recipe[]): Map<string, string> {
  const byRef = buildRecipeSlugMapByRef(recipes);
  const byId = new Map<string, string>();
  for (const [recipe, slug] of byRef.entries()) {
    if (recipe.id) {
      byId.set(recipe.id, slug);
    }
  }
  return byId;
}

/**
 * Returns the canonical URL slug for a recipe.
 * Uses the persisted `recipe.slug` when present; otherwise computes a deterministic
 * collision-free fallback slug across `allRecipes`.
 */
export function getRecipeSlug(recipe: Recipe, allRecipes?: Recipe[]): string {
  const stored = typeof recipe.slug === "string" ? recipe.slug.trim().toLowerCase() : "";
  if (stored) return stored;

  const base = slugifyTitle(recipe.title);
  if (!allRecipes || allRecipes.length === 0) return base;

  const byRef = buildRecipeSlugMapByRef(allRecipes);
  const direct = byRef.get(recipe);
  if (direct) return direct;

  if (recipe.id) {
    for (const [r, slug] of byRef.entries()) {
      if (r.id === recipe.id) return slug;
    }
  }

  const claimed = new Set<string>(byRef.values());
  for (const r of allRecipes) {
    if (Array.isArray(r.previousSlugs)) {
      for (const prev of r.previousSlugs) {
        if (typeof prev === "string" && prev.trim()) {
          claimed.add(prev.trim().toLowerCase());
        }
      }
    }
  }

  if (!claimed.has(base)) return base;
  let suffix = 2;
  while (claimed.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export interface SlugCandidateItem {
  id?: string;
  slug?: string;
  previousSlugs?: string[];
  title?: string;
  name?: string;
}

/**
 * Generates a unique slug for a newly created or imported recipe/collection,
 * avoiding collisions with existing active slugs, previousSlugs, and legacy titles.
 */
export function generateUniqueSlug(
  title: string,
  existing: SlugCandidateItem[],
  excludeId?: string
): string {
  const base = slugifyTitle(title);
  const taken = new Set<string>();

  for (const item of existing) {
    if (excludeId && item.id === excludeId) continue;

    if (typeof item.slug === "string" && item.slug.trim()) {
      taken.add(item.slug.trim().toLowerCase());
    } else {
      const label = item.title || item.name || "";
      if (label.trim()) {
        taken.add(slugifyTitle(label));
      }
    }

    if (Array.isArray(item.previousSlugs)) {
      for (const prev of item.previousSlugs) {
        if (typeof prev === "string" && prev.trim()) {
          taken.add(prev.trim().toLowerCase());
        }
      }
    }
  }

  if (!taken.has(base)) return base;

  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export type RecipeMatchSource = "slug" | "id" | "previousSlug" | "computed";

export interface RecipeSlugMatch {
  recipe: Recipe;
  matchedBy: RecipeMatchSource;
}

/**
 * Resolves a URL segment to a recipe in strict priority order:
 * 1. Stored `recipe.slug` (case-insensitive)
 * 2. Firestore `recipe.id` (exact, then case-insensitive)
 * 3. `recipe.previousSlugs` (case-insensitive)
 * 4. Deterministic fallback slug computed from title
 */
export function findRecipeBySlugOrId(
  recipes: Recipe[],
  rawParam: string
): RecipeSlugMatch | null {
  const trimmed = (rawParam || "").trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  for (const recipe of recipes) {
    if (typeof recipe.slug === "string" && recipe.slug.trim().toLowerCase() === lower) {
      return { recipe, matchedBy: "slug" };
    }
  }

  for (const recipe of recipes) {
    if (recipe.id && recipe.id === trimmed) {
      return { recipe, matchedBy: "id" };
    }
  }

  for (const recipe of recipes) {
    if (recipe.id && recipe.id.toLowerCase() === lower) {
      return { recipe, matchedBy: "id" };
    }
  }

  for (const recipe of recipes) {
    if (
      Array.isArray(recipe.previousSlugs) &&
      recipe.previousSlugs.some(
        (prev) => typeof prev === "string" && prev.trim().toLowerCase() === lower
      )
    ) {
      return { recipe, matchedBy: "previousSlug" };
    }
  }

  const slugByRef = buildRecipeSlugMapByRef(recipes);
  for (const recipe of recipes) {
    if (slugByRef.get(recipe) === lower) {
      return { recipe, matchedBy: "computed" };
    }
  }

  return null;
}

function buildCollectionSlugMapByRef(
  collections: RecipeCollection[]
): Map<RecipeCollection, string> {
  const byRef = new Map<RecipeCollection, string>();
  const claimed = new Set<string>();

  for (const col of collections) {
    if (typeof col.slug === "string" && col.slug.trim()) {
      const s = col.slug.trim().toLowerCase();
      byRef.set(col, s);
      claimed.add(s);
    }
  }

  for (const col of collections) {
    if (byRef.has(col)) continue;
    const base = slugifyTitle(col.name);
    if (!claimed.has(base)) {
      byRef.set(col, base);
      claimed.add(base);
    } else {
      let suffix = 2;
      while (claimed.has(`${base}-${suffix}`)) {
        suffix += 1;
      }
      const candidate = `${base}-${suffix}`;
      byRef.set(col, candidate);
      claimed.add(candidate);
    }
  }

  return byRef;
}

/**
 * Builds an O(N) collision-free map of `collection.id -> canonical slug` across
 * all collections, reserving stored slugs before assigning computed fallbacks.
 */
export function buildCollectionSlugMap(collections: RecipeCollection[]): Map<string, string> {
  const byRef = buildCollectionSlugMapByRef(collections);
  const byId = new Map<string, string>();
  for (const [col, slug] of byRef.entries()) {
    if (col.id) {
      byId.set(col.id, slug);
    }
  }
  return byId;
}

export function getCollectionSlug(
  collection: RecipeCollection,
  allCollections?: RecipeCollection[]
): string {
  const stored =
    typeof collection.slug === "string" ? collection.slug.trim().toLowerCase() : "";
  if (stored) return stored;

  const base = slugifyTitle(collection.name);
  if (!allCollections || allCollections.length === 0) return base;

  const byRef = buildCollectionSlugMapByRef(allCollections);
  const direct = byRef.get(collection);
  if (direct) return direct;

  if (collection.id) {
    for (const [col, slug] of byRef.entries()) {
      if (col.id === collection.id) return slug;
    }
  }

  const claimed = new Set<string>(byRef.values());
  if (!claimed.has(base)) return base;
  let suffix = 2;
  while (claimed.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export function findCollectionBySlugOrId(
  collections: RecipeCollection[],
  rawParam: string
): RecipeCollection | null {
  const trimmed = (rawParam || "").trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  for (const col of collections) {
    if (typeof col.slug === "string" && col.slug.trim().toLowerCase() === lower) {
      return col;
    }
  }

  for (const col of collections) {
    if (col.id === trimmed || col.id.toLowerCase() === lower) {
      return col;
    }
  }

  const slugByRef = buildCollectionSlugMapByRef(collections);
  for (const col of collections) {
    if (slugByRef.get(col) === lower) {
      return col;
    }
  }

  return null;
}
