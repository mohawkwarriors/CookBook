import { describe, it, expect } from "vitest";
import {
  slugifyTitle,
  buildRecipeSlugMap,
  buildCollectionSlugMap,
  getRecipeSlug,
  generateUniqueSlug,
  findRecipeBySlugOrId,
  getCollectionSlug,
  findCollectionBySlugOrId,
} from "../slugs";
import { Recipe, RecipeCollection } from "../../types";

function makeRecipe(overrides: Partial<Recipe>): Recipe {
  return {
    id: overrides.id,
    slug: overrides.slug,
    previousSlugs: overrides.previousSlugs,
    title: overrides.title ?? "Untitled",
    description: overrides.description ?? "",
    cuisine: overrides.cuisine ?? "Italian",
    cookingTime: overrides.cookingTime ?? 30,
    servings: overrides.servings ?? 4,
    ingredients: overrides.ingredients ?? [],
    instructions: overrides.instructions ?? [],
  };
}

describe("slugifyTitle", () => {
  it("normalizes diacritics, punctuation, and case", () => {
    expect(slugifyTitle("Crème Brûlée")).toBe("creme-brulee");
    expect(slugifyTitle("Rosemary & Sea Salt Focaccia!")).toBe("rosemary-sea-salt-focaccia");
    expect(slugifyTitle("  Jalapeño   Cornbread  ")).toBe("jalapeno-cornbread");
  });

  it("falls back to 'recipe' for empty or symbol-only titles", () => {
    expect(slugifyTitle("")).toBe("recipe");
    expect(slugifyTitle("!!!")).toBe("recipe");
  });

  it("truncates very long titles cleanly without trailing hyphens", () => {
    const slug = slugifyTitle("word ".repeat(30));
    expect(slug.length).toBeLessThanOrEqual(80);
    expect(slug.endsWith("-")).toBe(false);
  });
});

describe("generateUniqueSlug", () => {
  it("avoids collisions across stored slugs, legacy titles, and previousSlugs", () => {
    const existing = [
      { id: "1", slug: "focaccia", previousSlugs: ["classic-focaccia"], title: "Rosemary Focaccia" },
      { id: "2", title: "Focaccia" },
    ];
    expect(generateUniqueSlug("Focaccia", existing)).toBe("focaccia-2");
    expect(generateUniqueSlug("Classic Focaccia", existing)).toBe("classic-focaccia-2");
  });

  it("ignores excludeId when checking uniqueness", () => {
    const existing = [{ id: "1", slug: "focaccia", title: "Focaccia" }];
    expect(generateUniqueSlug("Focaccia", existing, "1")).toBe("focaccia");
  });

  it("increments suffix past existing numbered collisions", () => {
    const existing = [
      { id: "1", slug: "focaccia", title: "Focaccia" },
      { id: "2", slug: "focaccia-2", title: "Focaccia 2" },
    ];
    expect(generateUniqueSlug("Focaccia", existing)).toBe("focaccia-3");
  });
});

describe("findRecipeBySlugOrId", () => {
  const recipes: Recipe[] = [
    makeRecipe({
      id: "doc-1",
      slug: "focaccia",
      previousSlugs: ["old-focaccia"],
      title: "Rosemary Sea Salt Focaccia",
    }),
    makeRecipe({ id: "doc-2", title: "Butter Chicken" }),
    makeRecipe({ id: "doc-3", title: "Butter Chicken" }),
  ];

  it("matches stored slug case-insensitively", () => {
    const match = findRecipeBySlugOrId(recipes, "Focaccia");
    expect(match?.recipe.id).toBe("doc-1");
    expect(match?.matchedBy).toBe("slug");
  });

  it("matches Firestore ID fallback", () => {
    const match = findRecipeBySlugOrId(recipes, "doc-2");
    expect(match?.recipe.id).toBe("doc-2");
    expect(match?.matchedBy).toBe("id");
  });

  it("matches previousSlugs for renamed recipes", () => {
    const match = findRecipeBySlugOrId(recipes, "old-focaccia");
    expect(match?.recipe.id).toBe("doc-1");
    expect(match?.matchedBy).toBe("previousSlug");
  });

  it("deterministically disambiguates legacy recipes without stored slugs", () => {
    expect(getRecipeSlug(recipes[1], recipes)).toBe("butter-chicken");
    expect(getRecipeSlug(recipes[2], recipes)).toBe("butter-chicken-2");
    expect(findRecipeBySlugOrId(recipes, "butter-chicken")?.recipe.id).toBe("doc-2");
    expect(findRecipeBySlugOrId(recipes, "butter-chicken-2")?.recipe.id).toBe("doc-3");
  });

  it("never collides when duplicate legacy titles intersect a stored numbered slug", () => {
    const mixed: Recipe[] = [
      makeRecipe({ id: "a", title: "Pasta" }),
      makeRecipe({ id: "b", title: "Pasta" }),
      makeRecipe({ id: "c", title: "Pasta" }),
      makeRecipe({ id: "d", title: "Other", slug: "pasta-2" }),
    ];
    const map = buildRecipeSlugMap(mixed);
    expect(map.get("a")).toBe("pasta");
    expect(map.get("b")).toBe("pasta-3");
    expect(map.get("c")).toBe("pasta-4");
    expect(map.get("d")).toBe("pasta-2");

    expect(mixed.map((r) => getRecipeSlug(r, mixed))).toEqual([
      "pasta",
      "pasta-3",
      "pasta-4",
      "pasta-2",
    ]);
    expect(findRecipeBySlugOrId(mixed, "pasta-4")?.recipe.id).toBe("c");
  });

  it("returns null for unknown slugs", () => {
    expect(findRecipeBySlugOrId(recipes, "does-not-exist")).toBeNull();
  });
});

describe("collection slugs", () => {
  const cols: RecipeCollection[] = [
    { id: "c1", name: "Weeknight Dinners", recipeIds: [], createdAt: "2026-01-01" },
    { id: "c2", slug: "breads", name: "Sourdough & Breads", recipeIds: [], createdAt: "2026-01-02" },
  ];

  it("resolves collections by stored slug, computed slug, or id", () => {
    expect(getCollectionSlug(cols[0], cols)).toBe("weeknight-dinners");
    expect(findCollectionBySlugOrId(cols, "weeknight-dinners")?.id).toBe("c1");
    expect(findCollectionBySlugOrId(cols, "BREADS")?.id).toBe("c2");
    expect(findCollectionBySlugOrId(cols, "c1")?.id).toBe("c1");
  });

  it("avoids stored slug collisions in buildCollectionSlugMap and getCollectionSlug", () => {
    const colliding: RecipeCollection[] = [
      { id: "c1", slug: "dinner", name: "Dinner", recipeIds: [], createdAt: "2026-01-01" },
      { id: "c2", name: "Dinner", recipeIds: [], createdAt: "2026-01-02" },
    ];
    const colMap = buildCollectionSlugMap(colliding);
    expect(colMap.get("c1")).toBe("dinner");
    expect(colMap.get("c2")).toBe("dinner-2");
    expect(getCollectionSlug(colliding[1], colliding)).toBe("dinner-2");
    expect(findCollectionBySlugOrId(colliding, "dinner-2")?.id).toBe("c2");
  });
});
