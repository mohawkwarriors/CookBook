import { Recipe } from "../types";

/**
 * Strips combining diacritics and normalizes text for fast, accent-insensitive matching
 * (e.g. "jalapeno" matches "Jalapeño", "creme" matches "Crème").
 */
export function normalizeSearchText(text: string): string {
  return (text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Builds a precomputed search haystack per Recipe keyed by object reference.
 * Keying by Recipe identity guarantees zero collisions even for unsaved/generated recipes without an id.
 */
export function buildRecipeSearchIndex(recipes: Recipe[]): Map<Recipe, string> {
  const index = new Map<Recipe, string>();

  for (const recipe of recipes) {
    const parts: string[] = [];
    if (typeof recipe.title === "string" && recipe.title) parts.push(recipe.title);
    if (typeof recipe.description === "string" && recipe.description) parts.push(recipe.description);
    if (typeof recipe.cuisine === "string" && recipe.cuisine) parts.push(recipe.cuisine);
    if (typeof recipe.mealType === "string" && recipe.mealType) parts.push(recipe.mealType);

    if (Array.isArray(recipe.ingredients)) {
      for (const ing of recipe.ingredients) {
        if (ing && typeof ing.name === "string" && ing.name) {
          parts.push(ing.name);
        }
      }
    }

    index.set(recipe, normalizeSearchText(parts.join(" ")));
  }

  return index;
}

/**
 * Splits a search query into whitespace-separated tokens and checks whether EVERY token
 * appears in the precomputed haystack (e.g. "garlic focaccia" matches title + ingredients).
 */
export function matchesSearchQuery(haystack: string, rawQuery: string): boolean {
  const normalizedQuery = normalizeSearchText(rawQuery);
  if (!normalizedQuery) return true;

  const tokens = normalizedQuery.split(/\s+/);
  for (const token of tokens) {
    if (token && !haystack.includes(token)) {
      return false;
    }
  }
  return true;
}
