import { describe, expect, it } from "vitest";
import type { Ingredient } from "../../types";
import {
  computeIngredientMeasurements,
  detectDefaultUnitSystem,
  enrichIngredientsMeasurements,
  enrichRecipeMeasurements,
  extractDualMeasurementFromName,
  formatIngredientMeasurement,
  getCleanIngredientDisplayName,
} from "../ingredientMeasurements";

describe("ingredientMeasurements", () => {
  describe("extractDualMeasurementFromName", () => {
    it("extracts author-provided gram parentheticals and cleans ingredient names", () => {
      expect(extractDualMeasurementFromName("Unsalted Butter* (168g)", "cup")).toEqual({
        cleanedName: "Unsalted Butter*",
        gramAmount: 168,
      });

      expect(extractDualMeasurementFromName("Packed Light Brown Sugar (212g)", "cup")).toEqual({
        cleanedName: "Packed Light Brown Sugar",
        gramAmount: 212,
      });

      expect(extractDualMeasurementFromName("All-purpose Flour (220g)", "cup")).toEqual({
        cleanedName: "All-purpose Flour",
        gramAmount: 220,
      });

      expect(
        extractDualMeasurementFromName(
          "Semisweet or Bittersweet Chocolate Chips (or Roughly Chopped Chocolate) (210g)",
          "cups"
        )
      ).toEqual({
        cleanedName: "Semisweet or Bittersweet Chocolate Chips (or Roughly Chopped Chocolate)",
        gramAmount: 210,
      });
    });

    it("preserves component group tags while stripping redundant weight parentheticals", () => {
      expect(extractDualMeasurementFromName("All-Purpose Flour (240g) (Cake)", "cups")).toEqual({
        cleanedName: "All-Purpose Flour (Cake)",
        gramAmount: 240,
      });
    });

    it("extracts parenthetical volume when primary unit is grams", () => {
      expect(extractDualMeasurementFromName("All-purpose Flour (1 3/4 cups)", "g")).toEqual({
        cleanedName: "All-purpose Flour",
        volumeAmount: 1.75,
        volumeUnit: "cups",
      });

      expect(extractDualMeasurementFromName("Olive Oil (2 tbsp)", "g")).toEqual({
        cleanedName: "Olive Oil",
        volumeAmount: 2,
        volumeUnit: "tbsp",
      });

      expect(extractDualMeasurementFromName("/ 125 ml orange juice", "cup")).toEqual({
        cleanedName: "orange juice",
      });

      expect(extractDualMeasurementFromName("water (360 ml)", "cups")).toEqual({
        cleanedName: "water",
      });
    });

    it("preserves container sizes on cans/packages and fat ratios", () => {
      expect(
        extractDualMeasurementFromName("Chickpeas (15 oz), Drained and Rinsed", "can")
      ).toEqual({
        cleanedName: "Chickpeas (15 oz), Drained and Rinsed",
      });

      expect(
        extractDualMeasurementFromName("Sweetened Condensed Milk (14 oz) (Milk Soak)", "can")
      ).toEqual({
        cleanedName: "Sweetened Condensed Milk (14 oz) (Milk Soak)",
      });

      expect(extractDualMeasurementFromName("Ground Beef (80/20)", "lb")).toEqual({
        cleanedName: "Ground Beef (80/20)",
      });
    });
  });

  describe("detectDefaultUnitSystem", () => {
    it("defaults to grams when original recipe primarily uses grams/kg", () => {
      const focaccia: Ingredient[] = [
        { name: "Bread Flour", amount: 500, unit: "g" },
        { name: "Water", amount: 400, unit: "g" },
        { name: "Extra Virgin Olive Oil", amount: 20, unit: "g" },
        { name: "Instant Yeast", amount: 9, unit: "g" },
        { name: "Salt", amount: 12, unit: "g" },
      ];
      expect(detectDefaultUnitSystem(focaccia)).toBe("grams");
    });

    it("defaults to volume for US customary recipes including lb/oz and dual-unit cup recipes", () => {
      const cookies: Ingredient[] = [
        { name: "Unsalted Butter* (168g)", amount: 0.75, unit: "cup" },
        { name: "Packed Light Brown Sugar (212g)", amount: 1, unit: "cup" },
        { name: "All-purpose Flour (220g)", amount: 1.75, unit: "cup" },
        { name: "Baking Soda", amount: 0.75, unit: "teaspoon" },
      ];
      expect(detectDefaultUnitSystem(cookies)).toBe("volume");

      const biryani: Ingredient[] = [
        { name: "Basmati Rice (Rice)", amount: 2.5, unit: "cups" },
        { name: "Water (Rice)", amount: 1500, unit: "ml" },
        { name: "Cumin Seeds (Rice)", amount: 1, unit: "tsp" },
        { name: "Milk (Rice)", amount: 0.5, unit: "cup" },
        { name: "Plain Yogurt (Chicken)", amount: 1.5, unit: "tbsp" },
      ];
      expect(detectDefaultUnitSystem(biryani)).toBe("volume");
    });
  });

  describe("computeIngredientMeasurements", () => {
    it("uses culinary densities for flours, sugars, salts, spices, and fats", () => {
      expect(
        computeIngredientMeasurements({ name: "All-Purpose Flour (Cake)", amount: 1.5, unit: "cups" })
          .gramAmount
      ).toBe(180);

      expect(
        computeIngredientMeasurements({ name: "Granulated Sugar", amount: 1, unit: "cup" })
          .gramAmount
      ).toBe(200);

      expect(
        computeIngredientMeasurements({ name: "Fine Sea Salt", amount: 0.5, unit: "tsp" })
          .gramAmount
      ).toBe(3);

      expect(
        computeIngredientMeasurements({ name: "Kosher Salt", amount: 0.75, unit: "teaspoon" })
          .gramAmount
      ).toBe(3.5);

      expect(
        computeIngredientMeasurements({ name: "Ground Beef", amount: 1, unit: "lb" }).gramAmount
      ).toBe(454);

      expect(
        computeIngredientMeasurements({ name: "Unsalted Butter", amount: 1, unit: "stick" })
          .gramAmount
      ).toBe(113);
    });

    it("prefers author-provided dual weight over generic density table", () => {
      const result = computeIngredientMeasurements({
        name: "All-purpose Flour (220g)",
        amount: 1.75,
        unit: "cup",
      });
      expect(result.gramAmount).toBe(220);
      expect(result.cleanedName).toBe("All-purpose Flour");
      expect(result.confidence).toBe("exact");
    });

    it("converts grams to clean culinary volume units and converts meats/pasta to US weight", () => {
      const flour = computeIngredientMeasurements({ name: "Bread Flour", amount: 500, unit: "g" });
      expect(flour.volumeUnit).toBe("cups");
      expect(flour.volumeAmount).toBe(4);

      const oil = computeIngredientMeasurements({
        name: "Extra Virgin Olive Oil",
        amount: 20,
        unit: "g",
      });
      expect(oil.volumeUnit).toBe("tbsp");
      expect(oil.volumeAmount).toBe(1.5);

      const chicken = computeIngredientMeasurements({
        name: "Boneless Chicken Thighs",
        amount: 454,
        unit: "g",
      });
      expect(chicken.volumeAmount).toBe(1);
      expect(chicken.volumeUnit).toBe("lb");

      const pasta = computeIngredientMeasurements({
        name: "Spaghetti",
        amount: 227,
        unit: "g",
      });
      expect(pasta.volumeAmount).toBe(8);
      expect(pasta.volumeUnit).toBe("oz");
    });

    it("keeps whole produce counts, eggs, cans, qualitative units, and header rows unconvertible", () => {
      const cases: Ingredient[] = [
        { name: "Potatoes, Peeled", amount: 3, unit: "medium" },
        { name: "Onion, Finely Diced", amount: 0.5, unit: "medium" },
        { name: "Eggs, Separated", amount: 6, unit: "large" },
        { name: "Chickpeas (15 oz), Drained", amount: 1, unit: "can" },
        { name: "Salt", amount: 0, unit: "to taste" },
        { name: "Dough:", amount: 0, unit: "" },
      ];
      for (const ing of cases) {
        const res = computeIngredientMeasurements(ing);
        expect(res.confidence).toBe("unconvertible");
        expect(res.gramAmount).toBeUndefined();
        expect(res.volumeAmount).toBeUndefined();
      }
    });
  });

  describe("formatIngredientMeasurement & scaling", () => {
    it("formats Cups as fractions for non-whole numbers and Grams with decimal points", () => {
      const { recipe } = enrichRecipeMeasurements({
        defaultUnitSystem: undefined,
        ingredients: [
          { name: "Unsalted Butter* (168g)", amount: 0.75, unit: "cup" },
          { name: "All-purpose Flour (220g)", amount: 1.75, unit: "cup" },
          { name: "Granulated Sugar", amount: 0.33, unit: "cup" },
          { name: "Baking Soda", amount: 0.75, unit: "teaspoon" },
          { name: "Potatoes, Peeled", amount: 3, unit: "medium" },
          { name: "Salt", amount: 0, unit: "to taste" },
        ],
      });

      expect(recipe.defaultUnitSystem).toBe("volume");
      expect(recipe.ingredients[0].name).toBe("Unsalted Butter*");
      expect(recipe.ingredients[1].name).toBe("All-purpose Flour");

      // 1x scaling — Cups uses full-height fractions, Grams uses decimals
      expect(formatIngredientMeasurement(recipe.ingredients[0], "volume", 1)).toBe("3/4 cup");
      expect(formatIngredientMeasurement(recipe.ingredients[1], "volume", 1)).toBe("1 3/4 cups");
      expect(formatIngredientMeasurement(recipe.ingredients[2], "volume", 1)).toBe("1/3 cup");
      expect(formatIngredientMeasurement(recipe.ingredients[3], "volume", 1)).toBe("3/4 teaspoon");
      expect(formatIngredientMeasurement(recipe.ingredients[0], "grams", 1)).toBe("168 g");
      expect(formatIngredientMeasurement(recipe.ingredients[1], "grams", 1)).toBe("220 g");
      expect(formatIngredientMeasurement(recipe.ingredients[3], "grams", 1)).toBe("3.5 g");
      expect(formatIngredientMeasurement(recipe.ingredients[4], "grams", 1)).toBe("3 medium");
      expect(formatIngredientMeasurement(recipe.ingredients[5], "grams", 1)).toBe("to taste");

      // 2x scaling — Cups uses fractions with proper pluralization, Grams scales cleanly
      expect(formatIngredientMeasurement(recipe.ingredients[1], "volume", 2)).toBe("3 1/2 cups");
      expect(formatIngredientMeasurement(recipe.ingredients[1], "grams", 2)).toBe("440 g");
      expect(formatIngredientMeasurement(recipe.ingredients[4], "grams", 2)).toBe("6 medium");

      // Grams-native recipe converted to Cups uses fractions
      const { recipe: focaccia } = enrichRecipeMeasurements({
        defaultUnitSystem: undefined,
        ingredients: [
          { name: "Bread Flour", amount: 450, unit: "g" },
          { name: "Water", amount: 335, unit: "g" },
          { name: "Extra Virgin Olive Oil", amount: 20, unit: "g" },
          { name: "Salt", amount: 9, unit: "g" },
        ],
      });
      expect(formatIngredientMeasurement(focaccia.ingredients[0], "volume", 1, "grams")).toBe("3 1/2 cups");
      expect(formatIngredientMeasurement(focaccia.ingredients[1], "volume", 1, "grams")).toBe("1 1/3 cups");
      expect(formatIngredientMeasurement(focaccia.ingredients[2], "volume", 1, "grams")).toBe("1 1/2 tbsp");
      expect(formatIngredientMeasurement(focaccia.ingredients[3], "volume", 1, "grams")).toBe("1 1/2 tsp");
    });

    it("handles legacy un-migrated dual-unit ingredients defensively at render time", () => {
      const legacy: Ingredient = { name: "All-purpose Flour (220g)", amount: 1.75, unit: "cup" };
      expect(getCleanIngredientDisplayName(legacy)).toBe("All-purpose Flour");
      expect(formatIngredientMeasurement(legacy, "volume", 1)).toBe("1 3/4 cups");
      expect(formatIngredientMeasurement(legacy, "grams", 1)).toBe("220 g");
      expect(formatIngredientMeasurement(legacy, "grams", 2)).toBe("440 g");
    });
  });

  describe("edit invalidation & Firestore safety", () => {
    it("reuses prior refined values for unchanged rows and recomputes edited rows", () => {
      const previous: Ingredient[] = [
        { name: "Specialty Flour", amount: 1, unit: "cup", gramAmount: 135 },
        { name: "Granulated Sugar", amount: 1, unit: "cup", gramAmount: 200 },
      ];
      const edited: Ingredient[] = [
        { name: "Specialty Flour", amount: 1, unit: "cup" }, // unchanged
        { name: "Granulated Sugar", amount: 2, unit: "cups" }, // amount changed
      ];

      const { ingredients } = enrichIngredientsMeasurements(edited, {
        previousIngredients: previous,
      });

      expect(ingredients[0].gramAmount).toBe(135); // preserved
      expect(ingredients[1].gramAmount).toBe(400); // recomputed
    });

    it("never emits undefined properties (Firestore compatibility)", () => {
      const { ingredients } = enrichIngredientsMeasurements([
        { name: "Salt", amount: 0, unit: "to taste" },
        { name: "Potatoes", amount: 3, unit: "medium" },
        { name: "Flour", amount: 1, unit: "cup" },
      ]);

      for (const ing of ingredients) {
        for (const [, value] of Object.entries(ing)) {
          expect(value).not.toBeUndefined();
        }
      }
    });

    it("marks dual-unit author grams as gramSource:'source' and never overwrites them on save or forceRecompute", () => {
      const rawImported: Ingredient[] = [
        { name: "unsalted butter* (168g)", amount: 0.75, unit: "cup" },
        { name: "packed light brown sugar (212g)", amount: 1, unit: "cup" },
        { name: "all-purpose flour (220g)", amount: 1.75, unit: "cup" },
        { name: "semisweet chocolate chips (210g)", amount: 1.25, unit: "cups" },
        { name: "phyllo sheets (227g)", amount: 20, unit: "" },
        { name: "unsalted butter (113.5g)", amount: 0.5, unit: "cup" },
      ];

      // Step 1: initial URL parse enrichment strips parens and tags gramSource: "source"
      const firstPass = enrichIngredientsMeasurements(rawImported).ingredients;
      expect(firstPass.map((i) => i.gramAmount)).toEqual([168, 212, 220, 210, 227, 113.5]);
      expect(firstPass.every((i) => i.gramSource === "source")).toBe(true);
      expect(firstPass[4].name).toBe("phyllo sheets");
      expect(formatIngredientMeasurement(firstPass[5], "grams", 1)).toBe("113.5 g");
      expect(formatIngredientMeasurement(firstPass[4], "volume", 1)).toBe("20");
      expect(formatIngredientMeasurement(firstPass[4], "grams", 1)).toBe("227 g");

      // Step 2: saving a newly imported recipe re-runs enrichment WITHOUT previousIngredients
      const savePass = enrichIngredientsMeasurements(firstPass).ingredients;
      expect(savePass.map((i) => i.gramAmount)).toEqual([168, 212, 220, 210, 227, 113.5]);
      expect(savePass.every((i) => i.gramSource === "source")).toBe(true);

      // Step 3: Admin "Regenerate Cups & Gram Units" runs WITH forceRecompute: true
      const regenPass = enrichIngredientsMeasurements(savePass, {
        forceRecompute: true,
      }).ingredients;
      expect(regenPass.map((i) => i.gramAmount)).toEqual([168, 212, 220, 210, 227, 113.5]);
      expect(regenPass.every((i) => i.gramSource === "source")).toBe(true);
    });

    it("extracts source grams from mixed measurement+note parens while preserving descriptive notes", () => {
      const mixed = extractDualMeasurementFromName("Unsalted Butter (113g, softened)", "cup");
      expect(mixed).toEqual({
        cleanedName: "Unsalted Butter (softened)",
        gramAmount: 113,
      });

      const sticksOrGrams = extractDualMeasurementFromName("Unsalted Butter (1.5 sticks or 170g)", "cup");
      expect(sticksOrGrams).toEqual({
        cleanedName: "Unsalted Butter",
        gramAmount: 170,
      });
    });

    it("never lets AI conversion refinement overwrite source-verified gramAmount", async () => {
      const { enrichRecipeMeasurementsWithAI } = await import("../ingredientMeasurementsClient");
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            conversions: [
              // Even if AI returns a conflicting gramAmount on a gram-native fallback item,
              // source gramAmount must remain untouched while volumeAmount can be refined.
              { index: 0, gramAmount: 999, volumeAmount: 2, volumeUnit: "cups" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )) as unknown as typeof fetch;

      try {
        const ingredients: Ingredient[] = [
          { name: "Rare Artisan Heirloom Mystery Powder", amount: 185, unit: "g" },
        ];
        const result = await enrichRecipeMeasurementsWithAI({ ingredients });
        expect(result.ingredients[0].gramAmount).toBe(185);
        expect(result.ingredients[0].gramSource).toBe("source");
        expect(result.ingredients[0].volumeAmount).toBe(2);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it("fixes uppercase T (tbsp), shadowed density rules, anchored parens, ml-in-Cups, snapped pluralization, scaling demotion, and non-positional previousIngredients", async () => {
      const { lookupGramsPerCup, convertStepTemperatures, sanitizeIngredientForStorage } = await import(
        "../ingredientMeasurements"
      );
      const { sanitizeIngredientForStorage: directSanitizer } = await import("../ingredientSanitizer");
      expect(sanitizeIngredientForStorage).toBe(directSanitizer);

      // Uppercase "T" = Tablespoon (~14g butter), lowercase "t" = teaspoon (~4.5g butter)
      expect(computeIngredientMeasurements({ name: "Butter", amount: 1, unit: "T" }).gramAmount).toBe(14);
      expect(computeIngredientMeasurements({ name: "Butter", amount: 1, unit: "t" }).gramAmount).toBe(4.5);

      // Shadowed & missing culinary density rules
      expect(lookupGramsPerCup("cream of tartar")).toEqual({ gramsPerCup: 153.6, confidence: "table" });
      expect(lookupGramsPerCup("steel-cut oats")).toEqual({ gramsPerCup: 156, confidence: "table" });
      expect(lookupGramsPerCup("graham cracker crumbs")).toEqual({ gramsPerCup: 100, confidence: "table" });
      expect(lookupGramsPerCup("brown rice")).toEqual({ gramsPerCup: 195, confidence: "table" });
      expect(lookupGramsPerCup("puffed rice")).toEqual({ gramsPerCup: 28, confidence: "table" });
      expect(lookupGramsPerCup("butter lettuce")).toEqual({ gramsPerCup: 30, confidence: "table" });
      expect(lookupGramsPerCup("sugar snap peas")).toEqual({ gramsPerCup: 98, confidence: "table" });
      expect(lookupGramsPerCup("espresso powder")).toEqual({ gramsPerCup: 85, confidence: "table" });
      expect(lookupGramsPerCup("Assam black tea")).toEqual({ gramsPerCup: 68, confidence: "table" });
      expect(lookupGramsPerCup("milk powder")).toEqual({ gramsPerCup: 120, confidence: "table" });
      expect(lookupGramsPerCup("oregano")).toEqual({ gramsPerCup: 48, confidence: "table" });
      expect(lookupGramsPerCup("cumin")).toEqual({ gramsPerCup: 105, confidence: "table" });
      expect(lookupGramsPerCup("lemon zest")).toEqual({ gramsPerCup: 96, confidence: "table" });
      expect(lookupGramsPerCup("masa harina")).toEqual({ gramsPerCup: 114, confidence: "table" });

      // Anchored paren extraction: never corrupts "(200g each)" or "(1 tbsp melted for brushing)"
      expect(extractDualMeasurementFromName("Chicken Breasts (200g each)", "")).toEqual({
        cleanedName: "Chicken Breasts (200g each)",
      });
      expect(extractDualMeasurementFromName("Butter (1 tbsp melted for brushing)", "g")).toEqual({
        cleanedName: "Butter (1 tbsp melted for brushing)",
      });
      expect(extractDualMeasurementFromName("All-Purpose Flour (120-130g)", "cup")).toEqual({
        cleanedName: "All-Purpose Flour",
        gramAmount: 125,
      });
      expect(extractDualMeasurementFromName("Unsalted Butter (1 1/2 sticks; 170g)", "cup")).toEqual({
        cleanedName: "Unsalted Butter",
        gramAmount: 170,
      });

      // Metric ml converts cleanly in Cups mode even on volume-default recipes
      expect(
        formatIngredientMeasurement(
          { name: "Water (Rice)", amount: 1500, unit: "ml", gramAmount: 1500, volumeAmount: 6.25, volumeUnit: "cups" },
          "volume",
          1,
          "volume"
        )
      ).toBe("6 1/4 cups");

      // Snapped pluralization & expanded culinary unit plurals
      expect(formatIngredientMeasurement({ name: "Flour", amount: 0.667, unit: "cup" }, "volume", 1.5)).toBe("1 cup");
      expect(formatIngredientMeasurement({ name: "Flour", amount: 1, unit: "cup" }, "volume", 25 / 24)).toBe("1 cup");
      expect(formatIngredientMeasurement({ name: "Garlic", amount: 1, unit: "clove" }, "volume", 2)).toBe("2 cloves");
      expect(formatIngredientMeasurement({ name: "Garlic", amount: 3, unit: "cloves" }, "volume", 1 / 3)).toBe("1 clove");
      expect(formatIngredientMeasurement({ name: "Beans", amount: 1, unit: "can" }, "grams", 2)).toBe("2 cans");

      // Small scaled US volume unit demotion
      expect(formatIngredientMeasurement({ name: "Whole Milk", amount: 0.5, unit: "cup" }, "volume", 2 / 12)).not.toContain("1/16 cup");
      expect(formatIngredientMeasurement({ name: "Vanilla", amount: 1, unit: "tbsp" }, "volume", 0.25)).toBe("3/4 tsp");

      // Non-positional previousIngredients preserves prior density after deleting row 0
      const prev: Ingredient[] = [
        { name: "Mystery Spice A", amount: 1, unit: "tbsp", gramAmount: 8 },
        { name: "Mystery Spice B", amount: 2, unit: "tbsp", gramAmount: 19 },
      ];
      const afterDelete = enrichIngredientsMeasurements(
        [{ name: "Mystery Spice B", amount: 2, unit: "tbsp" }],
        { previousIngredients: prev }
      );
      expect(afterDelete.ingredients[0].gramAmount).toBe(19);

      // Step oven temperature conversion (°F <-> °C, dual-unit untouched)
      expect(convertStepTemperatures("Bake at 350°F for 20 minutes.", "grams")).toBe(
        "Bake at 175°C for 20 minutes."
      );
      expect(convertStepTemperatures("Bake at 350°F (175°C) for 20 minutes.", "grams")).toBe(
        "Bake at 350°F (175°C) for 20 minutes."
      );
      expect(convertStepTemperatures("Roast at 200°C until golden.", "volume")).toBe(
        "Roast at 390°F until golden."
      );
      expect(convertStepTemperatures("Cook chicken to 165°F internal.", "grams")).toBe(
        "Cook chicken to 74°C internal."
      );
    });
  });
});
