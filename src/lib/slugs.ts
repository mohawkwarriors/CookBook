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

/**
 * Returns the canonical URL slug for a recipe.
 * Uses the persisted `recipe.slug` when present; otherwise computes a deterministic
 * fallback slug (disambiguating duplicate titles across legacy docs in order).
 */
export function getRecipeSlug(recipe: Recipe, allRecipes?: Recipe[]): string {
  const stored = typeof recipe.slug === "string" ? recipe.slug.trim().toLowerCase() : "";
  if (stored) return stored;

  const base = slugifyTitle(recipe.title);
  if (!allRecipes || allRecipes.length === 0) return base;

  // Count how many earlier recipes (or stored slugs) claim this same base slug
  const storedSet = new Set<string>();
  for (const r of allRecipes) {
    if (r === recipe || (recipe.id && r.id === recipe.id)) continue;
    if (typeof r.slug === "string" && r.slug.trim()) {
      storedSet.add(r.slug.trim().toLowerCase());
    }
    if (Array.isArray(r.previousSlugs)) {
      for (const prev of r.previousSlugs) {
        if (typeof prev === "string" && prev.trim()) {
          storedSet.add(prev.trim().toLowerCase());
        }
      }
    }
  }

  let duplicateRank = 0;
  for (const r of allRecipes) {
    if (r === recipe || (recipe.id && r.id === recipe.id)) break;
    const rStored = typeof r.slug === "string" ? r.slug.trim().toLowerCase() : "";
    if (!rStored && slugifyTitle(r.title) === base) {
      duplicateRank += 1;
    }
  }

  if (duplicateRank === 0 && !storedSet.has(base)) {
    return base;
  }

  let suffix = duplicateRank === 0 ? 2 : duplicateRank + 1;
  let candidate = `${base}-${suffix}`;
  while (storedSet.has(candidate)) {
    suffix += 1;
    candidate = `${base}-${suffix}`;
  }
  return candidate;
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

  for (const recipe of recipes) {
    if (getRecipeSlug(recipe, recipes) === lower) {
      return { recipe, matchedBy: "computed" };
    }
  }

  return null;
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

  let duplicateRank = 0;
  for (const col of allCollections) {
    if (col === collection || col.id === collection.id) break;
    const cStored = typeof col.slug === "string" ? col.slug.trim().toLowerCase() : "";
    if (!cStored && slugifyTitle(col.name) === base) {
      duplicateRank += 1;
    }
  }

  return duplicateRank === 0 ? base : `${base}-${duplicateRank + 1}`;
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

  for (const col of collections) {
    if (getCollectionSlug(col, collections) === lower) {
      return col;
    }
  }

  return null;
}
