import { describe, it, expect } from "vitest";
import {
  buildRecipeSearchIndex,
  buildWeightedRecipeSearchIndex,
  isWithinEditDistanceOne,
  matchesSearchQuery,
  normalizeSearchText,
  scoreRecipeSearchMatch,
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

  it("supports typo tolerance on >= 5 char culinary terms while preventing short-word false positives", () => {
    expect(isWithinEditDistanceOne("iraini", "irani")).toBe(true);
    expect(isWithinEditDistanceOne("focacia", "focaccia")).toBe(true);
    expect(isWithinEditDistanceOne("biriyani", "biryani")).toBe(true);
    expect(isWithinEditDistanceOne("jalapneo", "jalapeno")).toBe(true);

    // Noise prevention
    expect(isWithinEditDistanceOne("rice", "rich")).toBe(false);
    expect(isWithinEditDistanceOne("rice", "dice")).toBe(false);
    expect(isWithinEditDistanceOne("cake", "bake")).toBe(false);
    expect(isWithinEditDistanceOne("cake", "make")).toBe(false);
    expect(isWithinEditDistanceOne("roast", "toast")).toBe(false);

    const iraniChai: Recipe = {
      id: "irani",
      title: "Hyderabadi Irani Chai",
      description: "Slow simmered café tea",
      cuisine: "Desi",
      mealType: "Drink",
      cookingTime: 25,
      servings: 2,
      ingredients: [{ name: "Green Cardamom", amount: 6, unit: "pods", group: "Tea Decoction" }],
      instructions: ["Simmer tea under dum."],
      notes: "Best paired with Osmania biscuits.",
    };
    const focaccia: Recipe = {
      id: "foc",
      title: "Crispy Focaccia",
      description: "Golden crust",
      cuisine: "Italian",
      cookingTime: 40,
      servings: 4,
      ingredients: [{ name: "Russet Potatoes", amount: 2, unit: "whole" }],
      instructions: [],
    };

    const weighted = buildWeightedRecipeSearchIndex([iraniChai, focaccia]);
    expect(scoreRecipeSearchMatch(weighted.get(iraniChai)!, "iraini chai")).toBeGreaterThan(0);
    expect(scoreRecipeSearchMatch(weighted.get(iraniChai)!, "osmania")).toBeGreaterThan(0);
    expect(scoreRecipeSearchMatch(weighted.get(iraniChai)!, "decoction")).toBeGreaterThan(0);
    expect(scoreRecipeSearchMatch(weighted.get(focaccia)!, "focacia")).toBeGreaterThan(0);
    expect(scoreRecipeSearchMatch(weighted.get(focaccia)!, "potato")).toBeGreaterThan(0);
  });

  it("supports bidirectional plurals and preserves words ending in -us/-ss", () => {
    const recipes: Recipe[] = [
      {
        id: "1",
        title: "Crispy Potato Bites",
        description: "",
        cuisine: "American",
        cookingTime: 30,
        servings: 4,
        ingredients: [{ name: "Taco Seasoning", amount: 1, unit: "tbsp" }],
        instructions: [],
      },
      {
        id: "2",
        title: "Creamy Hummus Bowl",
        description: "Served with curries",
        cuisine: "Middle Eastern",
        cookingTime: 15,
        servings: 2,
        ingredients: [{ name: "Couscous", amount: 1, unit: "cup" }],
        instructions: [],
      },
    ];

    const weighted = buildWeightedRecipeSearchIndex(recipes);
    expect(scoreRecipeSearchMatch(weighted.get(recipes[0])!, "potatoes")).toBeGreaterThan(0);
    expect(scoreRecipeSearchMatch(weighted.get(recipes[0])!, "tacos")).toBeGreaterThan(0);
    expect(scoreRecipeSearchMatch(weighted.get(recipes[1])!, "hummus")).toBeGreaterThan(0);
    expect(scoreRecipeSearchMatch(weighted.get(recipes[1])!, "curry")).toBeGreaterThan(0);
  });

  it("ranks title matches higher than ingredient and note matches", () => {
    const titleMatch: Recipe = {
      id: "title",
      title: "Cardamom Irani Chai",
      description: "",
      cuisine: "Desi",
      cookingTime: 20,
      servings: 2,
      ingredients: [{ name: "Black Tea", amount: 2, unit: "tbsp" }],
      instructions: [],
    };
    const ingMatch: Recipe = {
      id: "ing",
      title: "Spiced Rice Pudding",
      description: "",
      cuisine: "Desi",
      cookingTime: 40,
      servings: 4,
      ingredients: [{ name: "Cardamom Pods", amount: 4, unit: "" }],
      instructions: [],
    };
    const notesMatch: Recipe = {
      id: "notes",
      title: "Almond Biscotti",
      description: "",
      cuisine: "Italian",
      cookingTime: 45,
      servings: 8,
      ingredients: [{ name: "Almonds", amount: 1, unit: "cup" }],
      instructions: [],
      notes: "Optional: add a pinch of cardamom.",
    };

    const weighted = buildWeightedRecipeSearchIndex([notesMatch, ingMatch, titleMatch]);
    const sorted = [notesMatch, ingMatch, titleMatch].sort(
      (a, b) =>
        scoreRecipeSearchMatch(weighted.get(b)!, "cardamom") -
        scoreRecipeSearchMatch(weighted.get(a)!, "cardamom")
    );

    expect(sorted.map((r) => r.id)).toEqual(["title", "ing", "notes"]);
  });

  it("filters 500 recipes in well under 10ms using both legacy and weighted precomputed indexes", () => {
    const recipes = makeSyntheticRecipes(500);
    const index = buildRecipeSearchIndex(recipes);
    const weighted = buildWeightedRecipeSearchIndex(recipes);

    // 1-pass JIT warmup so parallel Vitest worker contention never causes cold-JIT flakes
    matchesSearchQuery(index.get(recipes[0]) ?? "", "warmup query");
    scoreRecipeSearchMatch(weighted.get(recipes[0])!, "warmup query");

    const startLegacy = performance.now();
    const legacyMatches = recipes.filter((r) =>
      matchesSearchQuery(index.get(r) ?? "", "jalapeno olive")
    );
    const legacyMs = performance.now() - startLegacy;

    const startWeighted = performance.now();
    const weightedMatches = recipes.filter(
      (r) => scoreRecipeSearchMatch(weighted.get(r)!, "jalapeno olive") > 0
    );
    const weightedMs = performance.now() - startWeighted;

    expect(legacyMatches).toHaveLength(1);
    expect(legacyMatches[0].id).toBe("rec-247");
    expect(weightedMatches).toHaveLength(1);
    expect(weightedMatches[0].id).toBe("rec-247");
    expect(legacyMs).toBeLessThan(10);
    expect(weightedMs).toBeLessThan(10);
  });

  it("stems olives/cloves/chives cleanly, folds query punctuation, indexes instructions, and avoids mid-word false positives", async () => {
    const { stemCulinaryToken } = await import("../recipeSearch");
    expect(stemCulinaryToken("olives")).toBe("olive");
    expect(stemCulinaryToken("cloves")).toBe("clove");
    expect(stemCulinaryToken("chives")).toBe("chive");
    expect(stemCulinaryToken("leaves")).toBe("leaf");
    expect(stemCulinaryToken("loaves")).toBe("loaf");

    expect(matchesSearchQuery("chicken stir fry", "stir-fry")).toBe(true);
    expect(matchesSearchQuery("zaatar flatbread", "za'atar")).toBe(true);

    const steak: Recipe = {
      id: "steak",
      title: "Grilled Ribeye Steak",
      description: "Drizzled with olive oil and graham dust",
      cuisine: "American",
      cookingTime: 20,
      servings: 2,
      ingredients: [{ name: "Ribeye Steak", amount: 1, unit: "lb" }],
      instructions: ["Air fry at 400F for 10 minutes."],
    };
    const weighted = buildWeightedRecipeSearchIndex([steak]);
    const entry = weighted.get(steak)!;

    expect(scoreRecipeSearchMatch(entry, "olives")).toBeGreaterThan(0);
    expect(scoreRecipeSearchMatch(entry, "air fry")).toBeGreaterThan(0);
    expect(scoreRecipeSearchMatch(entry, "tea")).toBe(0);
    expect(scoreRecipeSearchMatch(entry, "ham")).toBe(0);
  });
});
