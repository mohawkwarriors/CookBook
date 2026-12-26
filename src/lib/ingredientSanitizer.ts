import type { Ingredient } from "../types";

export function normalizeUnitKey(unit: string | undefined | null): string {
  const raw = (unit || "").trim();
  if (!raw) return "";
  // Preserve culinary uppercase "T" (Tablespoon = 15 ml) vs lowercase "t" (teaspoon = 5 ml)
  if (raw === "T" || raw === "T.") return "tbsp";
  return raw
    .toLowerCase()
    .replace(/\.+$/g, "")
    .replace(/\s+/g, " ");
}

export function roundGramAmount(grams: number): number {
  if (!Number.isFinite(grams) || grams <= 0) return 0;
  if (grams < 1) return Math.max(0.1, Math.round(grams * 10) / 10);
  if (grams < 10) return Math.round(grams * 2) / 2;
  return Math.round(grams);
}

export function roundVolumeNumber(val: number): number {
  if (!Number.isFinite(val) || val <= 0) return 0;
  return parseFloat(val.toFixed(2));
}

export function canonicalizeVolumeUnit(unit: string, amount: number): string {
  const key = normalizeUnitKey(unit);
  if (key === "cup" || key === "cups" || key === "c") {
    return amount > 1 ? "cups" : "cup";
  }
  if (
    key === "tbsp" ||
    key === "tbsps" ||
    key === "tbs" ||
    key === "tablespoon" ||
    key === "tablespoons"
  ) {
    return "tbsp";
  }
  if (key === "tsp" || key === "tsps" || key === "teaspoon" || key === "teaspoons" || key === "t") {
    return "tsp";
  }
  if (key === "lb" || key === "lbs" || key === "pound" || key === "pounds") {
    return amount > 1 ? "lbs" : "lb";
  }
  if (key === "oz" || key === "ounce" || key === "ounces") {
    return "oz";
  }
  if (
    key === "fl oz" ||
    key === "fl. oz" ||
    key === "fl. oz." ||
    key === "fluid oz" ||
    key === "fluid ounce" ||
    key === "fluid ounces"
  ) {
    return "fl oz";
  }
  return unit.trim();
}

/**
 * Lightweight, zero-dependency ingredient normalizer that strips undefined keys
 * so Firestore never rejects an ingredient object. Imported directly on boot so
 * the full culinary density table stays off the initial JS critical path.
 */
export function sanitizeIngredientForStorage(ing: Ingredient): Ingredient {
  const out: Ingredient = {
    name: typeof ing.name === "string" ? ing.name.trim() : "",
    amount:
      typeof ing.amount === "number" && Number.isFinite(ing.amount) && ing.amount >= 0
        ? ing.amount
        : 0,
    unit: typeof ing.unit === "string" ? ing.unit.trim() : "",
  };

  if (typeof ing.group === "string" && ing.group.trim()) {
    out.group = ing.group.trim();
  }
  if (typeof ing.gramAmount === "number" && Number.isFinite(ing.gramAmount) && ing.gramAmount > 0) {
    if (ing.gramSource === "source") {
      out.gramAmount = parseFloat(ing.gramAmount.toFixed(2));
      out.gramSource = "source";
    } else {
      out.gramAmount = roundGramAmount(ing.gramAmount);
    }
  }
  if (
    typeof ing.volumeAmount === "number" &&
    Number.isFinite(ing.volumeAmount) &&
    ing.volumeAmount > 0 &&
    typeof ing.volumeUnit === "string" &&
    ing.volumeUnit.trim()
  ) {
    out.volumeAmount = roundVolumeNumber(ing.volumeAmount);
    out.volumeUnit = canonicalizeVolumeUnit(ing.volumeUnit, out.volumeAmount);
    if (ing.volumeSource === "source") {
      out.volumeSource = "source";
    }
  }

  return out;
}
