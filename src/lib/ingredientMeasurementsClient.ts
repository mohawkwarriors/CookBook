import type { Ingredient, Recipe } from "../types";
import {
  enrichRecipeMeasurements,
  sanitizeIngredientForStorage,
} from "./ingredientMeasurements";

interface ApiConversionItem {
  index: number;
  gramAmount?: number;
  volumeAmount?: number;
  volumeUnit?: string;
}

/**
 * Enriches a recipe with deterministic culinary conversions immediately, then performs
 * a best-effort, timeout-bounded Gemini refinement via `/api/convert-ingredients` ONLY
 * for unrecognized/fallback ingredients. Never throws or blocks saving if offline/unavailable.
 */
export async function enrichRecipeMeasurementsWithAI<
  T extends Pick<Recipe, "ingredients" | "defaultUnitSystem">
>(
  recipe: T,
  options?: {
    previousIngredients?: Ingredient[];
    forceRecompute?: boolean;
    timeoutMs?: number;
    skipAi?: boolean;
  }
): Promise<T> {
  const { recipe: enriched, fallbackIndices } = enrichRecipeMeasurements(recipe, {
    previousIngredients: options?.previousIngredients,
    forceRecompute: options?.forceRecompute,
  });

  if (options?.skipAi || fallbackIndices.length === 0 || typeof fetch !== "function") {
    return enriched;
  }

  const itemsToRefine = fallbackIndices
    .map((index) => {
      const ing = enriched.ingredients[index];
      if (!ing) return null;
      return {
        index,
        name: ing.name,
        amount: ing.amount,
        unit: ing.unit,
      };
    })
    .filter((item): item is { index: number; name: string; amount: number; unit: string } =>
      Boolean(item)
    );

  if (itemsToRefine.length === 0) {
    return enriched;
  }

  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? 5_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch("/api/convert-ingredients", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ingredients: itemsToRefine }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return enriched;
    }

    const payload = (await response.json()) as { conversions?: ApiConversionItem[] } | null;
    const conversions = Array.isArray(payload?.conversions) ? payload.conversions : [];
    if (conversions.length === 0) {
      return enriched;
    }

    const nextIngredients = [...enriched.ingredients];
    for (const item of conversions) {
      if (
        !item ||
        typeof item.index !== "number" ||
        !Number.isInteger(item.index) ||
        item.index < 0 ||
        item.index >= nextIngredients.length
      ) {
        continue;
      }
      const existing = nextIngredients[item.index];
      if (!existing) continue;

      const updated: Ingredient = {
        ...existing,
        ...(existing.gramSource !== "source" &&
        typeof item.gramAmount === "number" &&
        Number.isFinite(item.gramAmount) &&
        item.gramAmount > 0
          ? { gramAmount: item.gramAmount }
          : {}),
        ...(existing.volumeSource !== "source" &&
        typeof item.volumeAmount === "number" &&
        Number.isFinite(item.volumeAmount) &&
        item.volumeAmount > 0 &&
        typeof item.volumeUnit === "string" &&
        item.volumeUnit.trim()
          ? { volumeAmount: item.volumeAmount, volumeUnit: item.volumeUnit.trim() }
          : {}),
      };
      nextIngredients[item.index] = sanitizeIngredientForStorage(updated);
    }

    return {
      ...enriched,
      ingredients: nextIngredients,
    };
  } catch {
    // Non-blocking: return deterministic conversions when offline or API unavailable
    return enriched;
  } finally {
    clearTimeout(timer);
  }
}
