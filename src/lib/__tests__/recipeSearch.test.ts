import { describe, it, expect } from "vitest";
import {
  buildRecipeSearchIndex,
  matchesSearchQuery,
  normalizeSearchText,
} from "../recipeSearch";
import { Recipe } from "../../types";

function makeSyntheticRecipes(count: number): Recipe[] {
  const cuisines = ["Italian", "Desi", "Persian", "Mexican", "Thai", "American", "French"];
  const mealTypes: Recipe["mealType"][] = ["Main", "Starter", "Side", "Dessert", "Snack", "Drink"];
  const list: Recipe[] = [];

  for (let i = 0; i < count; i++) {
    list.push({
      id: `rec-${i}`,
      title: i === 247 ? "Rosemary Jalapeño Focaccia" : `Signature Dish #${i}`,
      description: `Editorial home kitchen recipe number ${i} with roasted aromatics.`,
      cuisine: cuisines[i % cuisines.length],
      mealType: mealTypes[i % mealTypes.length],
      cookingTime: 15 + (i % 90),
      servings: 4,
      ingredients: [
        { name: i === 247 ? "Extra Virgin Olive Oil" : `Pantry Staple ${i % 20}`, amount: 2, unit: "tbsp" },
        { name: i % 5 === 0 ? "Fresh Garlic" : "Sea Salt", amount: 1, unit: "tsp" },
      ],
      instructions: ["Prep ingredients.", "Cook until golden."],
    });
  }
  return list;
}

describe("recipeSearch", () => {
  it("matches multi-word queries across title, cuisine, and ingredients with diacritic folding", () => {
    const recipes = makeSyntheticRecipes(300);
    const index = buildRecipeSearchIndex(recipes);
    const focaccia = recipes[247];
    const haystack = index.get(focaccia)!;

    expect(normalizeSearchText("Jalapeño")).toBe("jalapeno");
    expect(matchesSearchQuery(haystack, "jalapeno focaccia")).toBe(true);
    expect(matchesSearchQuery(haystack, "rosemary olive oil")).toBe(true);
    expect(matchesSearchQuery(haystack, "rosemary butter")).toBe(false);
    expect(matchesSearchQuery(haystack, "   ")).toBe(true);
  });

  it("handles unsaved recipes without an id safely without Map key collisions", () => {
    const r1: Recipe = {
      title: "Crispy Focaccia",
      description: "",
      cuisine: "Italian",
      cookingTime: 40,
      servings: 4,
      ingredients: [{ name: "Flour", amount: 500, unit: "g" }],
      instructions: [],
    };
    const r2: Recipe = {
      title: "Mango Lassi",
      description: "",
      cuisine: "Desi",
      cookingTime: 5,
      servings: 2,
      ingredients: [{ name: "Yogurt", amount: 1, unit: "cup" }],
      instructions: [],
    };

    const index = buildRecipeSearchIndex([r1, r2]);
    expect(index.size).toBe(2);
    expect(matchesSearchQuery(index.get(r1)!, "focaccia")).toBe(true);
    expect(matchesSearchQuery(index.get(r2)!, "focaccia")).toBe(false);
  });

  it("filters 500 recipes in well under 10ms using the precomputed index", () => {
    const recipes = makeSyntheticRecipes(500);
    const index = buildRecipeSearchIndex(recipes);

    const start = performance.now();
    const matches = recipes.filter((r) =>
      matchesSearchQuery(index.get(r) ?? "", "jalapeno olive")
    );
    const elapsedMs = performance.now() - start;

    expect(matches).toHaveLength(1);
    expect(matches[0].id).toBe("rec-247");
    expect(elapsedMs).toBeLessThan(10);
  });
});
