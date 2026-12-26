import { describe, expect, it } from "vitest";
import type { Ingredient } from "../../types";
import {
  flattenIngredientSections,
  flattenInstructionSections,
  formatComponentLabel,
  ingredientsToSections,
  instructionsToSections,
  parseIngredientGroups,
  parseInstructionChapters,
} from "../recipeComponents";

describe("recipeComponents editor round-trip helpers", () => {
  it("normalizes component labels for chapter prefix compatibility", () => {
    expect(formatComponentLabel("  crust:  ")).toBe("Crust");
    expect(formatComponentLabel("final   dough")).toBe("Final dough");
    expect(formatComponentLabel("BBQ Sauce::")).toBe("BBQ Sauce");
    expect(formatComponentLabel("   ")).toBe("");
  });

  it("keeps flat single-component ingredients ungrouped", () => {
    const flat: Ingredient[] = [
      { name: "Water", amount: 700, unit: "ml" },
      { name: "00 flour", amount: 1250, unit: "g" },
    ];
    const sections = ingredientsToSections(flat);
    expect(sections).toHaveLength(1);
    expect(sections[0].title).toBe("");
    expect(sections[0].items).toEqual(flat);

    const saved = flattenIngredientSections(sections);
    expect(saved).toEqual(flat);
    expect(saved.every((i) => i.group === undefined)).toBe(true);
  });

  it("round-trips multi-section ingredients like Mixed Berry Cheesecake", () => {
    const ingredients: Ingredient[] = [
      { name: "Graham Cracker Crumbs", amount: 1.5, unit: "cups", group: "Crust", gramAmount: 180 },
      { name: "Granulated Sugar", amount: 2, unit: "tbsp", group: "Crust" },
      { name: "Cream Cheese", amount: 32, unit: "oz", group: "Cheesecake" },
      { name: "Sour Cream", amount: 0.67, unit: "cup", group: "Cheesecake" },
      { name: "Fresh Mixed Berries", amount: 1, unit: "for garnish", group: "Garnish" },
    ];

    const sections = ingredientsToSections(ingredients, ["Crust", "Cheesecake"]);
    expect(sections.map((s) => ({ title: s.title, count: s.items.length }))).toEqual([
      { title: "Crust", count: 2 },
      { title: "Cheesecake", count: 2 },
      { title: "Garnish", count: 1 },
    ]);
    // Preserves pre-computed gram amounts
    expect(sections[0].items[0].gramAmount).toBe(180);

    const saved = flattenIngredientSections(sections);
    const reparsed = parseIngredientGroups(saved, ["Crust", "Cheesecake"]);
    expect(reparsed.isGrouped).toBe(true);
    expect(reparsed.groups.map((g) => g.title)).toEqual(["Crust", "Cheesecake", "Garnish"]);
    expect(reparsed.groups[0].items[0].ingredient.gramAmount).toBe(180);
  });

  it("converts legacy trailing-paren and prefix ingredients into clean explicit groups", () => {
    const legacy: Ingredient[] = [
      { name: "Plain Yogurt (Curry)", amount: 1, unit: "cup" },
      { name: "Onion (Curry)", amount: 2, unit: "medium" },
      { name: "Bread Flour (Dough)", amount: 500, unit: "g" },
      { name: "Dough: Water", amount: 350, unit: "ml" },
    ];
    const sections = ingredientsToSections(legacy, ["Curry", "Dough"]);
    expect(sections.map((s) => s.title)).toEqual(["Curry", "Dough"]);
    expect(sections[0].items.map((i) => i.name)).toEqual(["Plain Yogurt", "Onion"]);
    expect(sections[1].items.map((i) => i.name)).toEqual(["Bread Flour", "Water"]);

    const saved = flattenIngredientSections(sections);
    expect(saved.every((i) => Boolean(i.group))).toBe(true);
    expect(saved[0].name).toBe("Plain Yogurt");
    expect(saved[0].group).toBe("Curry");
  });

  it("defaults empty section names when flattening multi-section ingredients", () => {
    const saved = flattenIngredientSections([
      {
        id: "a",
        title: "",
        items: [{ name: "Flour", amount: 500, unit: "g" }],
      },
      {
        id: "b",
        title: "garnish",
        items: [{ name: "Basil", amount: 1, unit: "as needed" }],
      },
    ]);
    expect(saved.map((i) => i.group)).toEqual(["Main", "Garnish"]);
    expect(parseIngredientGroups(saved).isGrouped).toBe(true);
  });

  it("keeps flat instructions unprefixed", () => {
    const flat = ["Mix dry ingredients.", "Bake for 20 minutes."];
    const sections = instructionsToSections(flat);
    expect(sections).toHaveLength(1);
    expect(sections[0].title).toBe("");
    expect(sections[0].steps).toEqual(flat);

    expect(flattenInstructionSections(sections)).toEqual(flat);
  });

  it("round-trips multi-part instructions compatible with parseInstructionChapters", () => {
    const instructions = [
      "Crust: Preheat the oven to 325°F.",
      "Crust: Press crumbs into springform pan.",
      "Cheesecake: Beat cream cheese until smooth.",
      "Cheesecake: Pour over crust and bake.",
    ];

    const sections = instructionsToSections(instructions);
    expect(sections).toHaveLength(2);
    expect(sections[0].title).toBe("Crust");
    expect(sections[0].steps).toEqual([
      "Preheat the oven to 325°F.",
      "Press crumbs into springform pan.",
    ]);
    expect(sections[1].title).toBe("Cheesecake");
    expect(sections[1].steps).toEqual([
      "Beat cream cheese until smooth.",
      "Pour over crust and bake.",
    ]);

    const saved = flattenInstructionSections(sections);
    expect(saved).toEqual(instructions);

    const parsed = parseInstructionChapters(saved);
    expect(parsed.isMultiComponent).toBe(true);
    expect(parsed.chapters.map((c) => ({ title: c.title, count: c.steps.length }))).toEqual([
      { title: "Crust", count: 2 },
      { title: "Cheesecake", count: 2 },
    ]);
  });

  it("capitalizes lowercase part titles and skips empty steps on save", () => {
    const saved = flattenInstructionSections([
      { id: "p1", title: "poolish", steps: ["Mix water, yeast, and flour.", "   "] },
      { id: "p2", title: "dough", steps: ["Combine with remaining water."] },
    ]);
    expect(saved).toEqual([
      "Poolish: Mix water, yeast, and flour.",
      "Dough: Combine with remaining water.",
    ]);
    expect(parseInstructionChapters(saved).isMultiComponent).toBe(true);
  });

  it("preserves colons inside step text during round-trip", () => {
    const saved = flattenInstructionSections([
      { id: "p1", title: "Crust", steps: ["Tip: press crumbs firmly."] },
      { id: "p2", title: "Filling", steps: ["Bake at 325F: do not open door."] },
    ]);
    const parsed = parseInstructionChapters(saved);
    expect(parsed.chapters[0].steps[0].text).toBe("Tip: press crumbs firmly.");
    expect(parsed.chapters[1].steps[0].text).toBe("Bake at 325F: do not open door.");
  });
});
