import { describe, expect, it } from "vitest";
import {
  normalizeComponentKey,
  parseIngredientGroups,
  parseInstructionChapters,
} from "../recipeComponents";
import {
  buildInstructionBlocks,
  parseStepDuration,
} from "../stepScheduler";
import {
  MAX_TIMER_REMAINING_MS,
  parseScheduleTimerRequest,
} from "../timerApiValidation";
import { STARTER_RECIPES } from "../../data/starterRecipes";

describe("recipeComponents", () => {
  it("normalizes component keys stripping leading 'for (the) ' and diacritics", () => {
    expect(normalizeComponentKey("For the Frosting")).toBe("frosting");
    expect(normalizeComponentKey("Frosting")).toBe("frosting");
    expect(normalizeComponentKey("For Milk Soak")).toBe("milk soak");
    expect(normalizeComponentKey("Crème Pâtissière")).toBe("creme patissiere");
  });

  it("gives explicit standalone header rows priority over trailing parenthetical notes", () => {
    const parsed = parseIngredientGroups([
      { name: "Dough:", amount: 0, unit: "" },
      { name: "All-Purpose Flour (unbleached)", amount: 2, unit: "cups" },
      { name: "Butter (organic)", amount: 1, unit: "stick" },
      { name: "Filling:", amount: 0, unit: "" },
      { name: "Brown Sugar (organic)", amount: 1, unit: "cup" },
      { name: "Cinnamon", amount: 1, unit: "tbsp" },
    ]);

    expect(parsed.isGrouped).toBe(true);
    expect(parsed.groups.map((g) => g.title)).toEqual(["Dough", "Filling"]);
    expect(parsed.groups[0].items.map((i) => i.displayName)).toEqual([
      "All-Purpose Flour (unbleached)",
      "Butter (organic)",
    ]);
    expect(parsed.groups[1].items.map((i) => i.displayName)).toEqual([
      "Brown Sugar (organic)",
      "Cinnamon",
    ]);
  });

  it("does not falsely group single-component recipes on repeated prep parentheticals", () => {
    const parsed = parseIngredientGroups([
      { name: "Onion (thinly sliced)", amount: 1, unit: "medium" },
      { name: "Garlic (thinly sliced)", amount: 3, unit: "cloves" },
      { name: "Olive Oil", amount: 2, unit: "tbsp" },
      { name: "Salt", amount: 1, unit: "tsp" },
      { name: "Pasta", amount: 1, unit: "lb" },
    ]);
    expect(parsed.isGrouped).toBe(false);
  });

  it("supports Unicode chapter prefixes and rejects non-component prose labels", () => {
    const unicodeChapters = parseInstructionChapters([
      "Crème Pâtissière: Whisk yolks and sugar.",
      "Pâte Brisée: Cut cold butter into flour.",
    ]);
    expect(unicodeChapters.isMultiComponent).toBe(true);
    expect(unicodeChapters.chapters.map((c) => c.title)).toEqual([
      "Crème Pâtissière",
      "Pâte Brisée",
    ]);

    const proseLabels = parseInstructionChapters([
      "Make ahead: Chill the dough overnight in the fridge.",
      "To serve: Top with fresh cilantro and lime wedges.",
    ]);
    expect(proseLabels.isMultiComponent).toBe(false);
  });
});

describe("stepScheduler", () => {
  it("handles cross-unit ranges, 'or' alternatives, compact durations, and storage sentences accurately", () => {
    expect(parseStepDuration("Simmer for 45 minutes to 1 hour until tender.").durationMinutes).toBe(60);
    expect(parseStepDuration("Process for 30 seconds to 1 minute until smooth.").durationMinutes).toBe(1);
    expect(parseStepDuration("Bake for 25 minutes (or 35 minutes for a darker crust).").durationMinutes).toBe(35);
    expect(parseStepDuration("Chill for 30 minutes, or overnight.").durationMinutes).toBe(30);
    expect(parseStepDuration("Cook for 1h 30m until tender.").durationMinutes).toBe(90);
    expect(parseStepDuration("Allow a 10-minute rest before slicing.").durationMinutes).toBe(10);
    expect(parseStepDuration("Will last up to 5 days in the fridge.").durationMinutes).toBe(0);
  });

  it("does not treat sequential 'For the ...' or 'While still warm' steps as parallel", () => {
    const blocks1 = buildInstructionBlocks([
      { step: "Bake cake for 20 minutes and cool completely.", idx: 0, displayNumber: 1 },
      { step: "For the topping, spread whipped cream over the cooled cake.", idx: 1, displayNumber: 2 },
    ]);
    expect(blocks1.map((b) => b.type)).toEqual(["single", "single"]);

    const blocks2 = buildInstructionBlocks([
      { step: "Bake cake for 20 minutes.", idx: 0, displayNumber: 1 },
      { step: "While the cake is still warm, poke holes across the top.", idx: 1, displayNumber: 2 },
    ]);
    expect(blocks2.map((b) => b.type)).toEqual(["single", "single"]);

    const blocks3 = buildInstructionBlocks([
      { step: "Simmer broth for 20 minutes.", idx: 0, displayNumber: 1 },
      { step: "Meanwhile, prepare the garlic yogurt sauce in a separate bowl.", idx: 1, displayNumber: 2 },
    ]);
    expect(blocks3.map((b) => b.type)).toEqual(["parallel"]);
  });
});

describe("timerApiValidation 7-day cold ferment limit", () => {
  it("accepts 72-hour cold ferment timers without clamping to 48 hours", () => {
    expect(MAX_TIMER_REMAINING_MS).toBe(7 * 24 * 60 * 60 * 1000);
    const p256dh = Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 1)]).toString("base64url");
    const auth = Buffer.alloc(16, 2).toString("base64url");
    const parsed = parseScheduleTimerRequest({
      timerId: "dough:0",
      revision: "rev-1",
      remainingMs: 72 * 60 * 60 * 1000,
      subscription: {
        endpoint: "https://fcm.googleapis.com/fcm/send/test-token",
        keys: { p256dh, auth },
      },
      payload: {
        title: "Cold Ferment Done",
        body: "Dough ready",
        url: "/recipe/focaccia/cook?step=1",
      },
    });
    expect(parsed.ok).toBe(true);
    expect(parsed.data?.remainingMs).toBe(72 * 60 * 60 * 1000);
  });
});

describe("STARTER_RECIPES data integrity", () => {
  it("provides permanent slugs, accurate cookingTime, and aligned Aush chapters & ingredients", () => {
    expect(STARTER_RECIPES.every((r) => Boolean(r.slug && r.slug.length > 0))).toBe(true);

    const cutlets = STARTER_RECIPES.find((r) => r.id === "01-aloo-cutlets")!;
    expect(cutlets.cookingTime).toBeGreaterThanOrEqual(60);

    const aush = STARTER_RECIPES.find((r) => r.id === "03-aush")!;
    const aushMethod = parseInstructionChapters(aush.instructions);
    expect(aushMethod.chapters.map((c) => c.title)).toContain("Yogurt Sauce");
    expect(aushMethod.chapters[aushMethod.chapters.length - 1].title).toBe("Assembly");
    expect(aush.cuisine).toBe("Middle Eastern");

    const skewers = STARTER_RECIPES.find((r) => r.id === "68-persian-saffron-chicken-skewers")!;
    expect(skewers.cookingTime).toBeGreaterThanOrEqual(165);
    expect(skewers.ingredients.some((i) => /warm water/i.test(i.name))).toBe(true);

    const tresLeches = STARTER_RECIPES.find((r) => r.id === "79-tres-leches-cake")!;
    expect(tresLeches.cookingTime).toBeGreaterThanOrEqual(180);
    expect(tresLeches.instructions.some((s) => s.includes("0.5 cup"))).toBe(false);
  });
});
