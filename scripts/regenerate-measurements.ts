import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { initializeApp } from "firebase/app";
import {
  collection,
  doc,
  getDocs,
  getFirestore,
  writeBatch,
} from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json";
import { STARTER_RECIPES } from "../src/data/starterRecipes";
import type { Ingredient, Recipe } from "../src/types";
import {
  enrichRecipeMeasurements,
  sanitizeIngredientForStorage,
} from "../src/lib/ingredientMeasurements";
import { convertIngredientsWithGemini } from "../src/lib/geminiRecipes";

dotenv.config();

const args = new Set(process.argv.slice(2));
const isDryRun = args.has("--dry-run");
const starterOnly = args.has("--starter-only");
const includeStarter = args.has("--starter") || starterOnly;

async function enrichWithOptionalGemini(recipe: Recipe): Promise<{
  enriched: Recipe;
  cleanedDualNames: number;
  fallbackCount: number;
}> {
  const originalNames = (recipe.ingredients || []).map((i) => i.name);
  const { recipe: baseEnriched, fallbackIndices } = enrichRecipeMeasurements(recipe, {
    forceRecompute: true,
  });

  let finalIngredients = baseEnriched.ingredients;

  if (fallbackIndices.length > 0 && process.env.GEMINI_API_KEY?.trim()) {
    const items = fallbackIndices
      .map((index) => {
        const ing = baseEnriched.ingredients[index];
        if (!ing) return null;
        return { index, name: ing.name, amount: ing.amount, unit: ing.unit };
      })
      .filter((x): x is { index: number; name: string; amount: number; unit: string } => Boolean(x));

    if (items.length > 0) {
      const aiRes = await convertIngredientsWithGemini({
        ingredients: items,
        geminiApiKey: process.env.GEMINI_API_KEY,
        geminiModel: process.env.GEMINI_MODEL,
      });
      if (aiRes.ok && aiRes.data?.conversions?.length) {
        const next = [...finalIngredients];
        for (const conv of aiRes.data.conversions) {
          const existing = next[conv.index];
          if (!existing) continue;
          const merged: Ingredient = {
            ...existing,
            ...(typeof conv.gramAmount === "number" && conv.gramAmount > 0
              ? { gramAmount: conv.gramAmount }
              : {}),
            ...(typeof conv.volumeAmount === "number" &&
            conv.volumeAmount > 0 &&
            conv.volumeUnit
              ? { volumeAmount: conv.volumeAmount, volumeUnit: conv.volumeUnit }
              : {}),
          };
          next[conv.index] = sanitizeIngredientForStorage(merged);
        }
        finalIngredients = next;
      }
    }
  }

  let cleanedDualNames = 0;
  finalIngredients.forEach((ing, idx) => {
    if (originalNames[idx] && originalNames[idx].trim() !== ing.name.trim()) {
      cleanedDualNames += 1;
    }
  });

  return {
    enriched: {
      ...baseEnriched,
      ingredients: finalIngredients,
    },
    cleanedDualNames,
    fallbackCount: fallbackIndices.length,
  };
}

async function regenerateStarterFile() {
  const updated: Recipe[] = [];
  let gramsDefault = 0;
  let cupsDefault = 0;
  let dualCleaned = 0;

  for (const recipe of STARTER_RECIPES) {
    const res = await enrichWithOptionalGemini(recipe);
    updated.push(res.enriched);
    if (res.enriched.defaultUnitSystem === "grams") gramsDefault += 1;
    else cupsDefault += 1;
    dualCleaned += res.cleanedDualNames;
  }

  const outPath = path.resolve(process.cwd(), "src/data/starterRecipes.ts");
  const fileContent = `import { Recipe } from "../types";\n\nexport const STARTER_RECIPES: Recipe[] = ${JSON.stringify(
    updated,
    null,
    2
  )};\n`;

  if (isDryRun) {
    console.log(
      `[DRY RUN] starterRecipes.ts: ${updated.length} recipes (${gramsDefault} Grams default, ${cupsDefault} Cups default, ${dualCleaned} dual names cleaned).`
    );
  } else {
    fs.writeFileSync(outPath, fileContent, "utf-8");
    console.log(
      `Updated src/data/starterRecipes.ts: ${updated.length} recipes (${gramsDefault} Grams default, ${cupsDefault} Cups default, ${dualCleaned} dual names cleaned).`
    );
  }
}

async function regenerateFirestore() {
  const app = initializeApp(firebaseConfig);
  const databaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;
  const db = getFirestore(app, databaseId);

  console.log("Fetching existing recipes from Firestore...");
  const snap = await getDocs(collection(db, "recipes"));
  const docs: Array<{ id: string; data: Recipe }> = [];
  snap.forEach((d) => {
    docs.push({ id: d.id, data: d.data() as Recipe });
  });

  console.log(`Found ${docs.length} recipe(s) in Firestore.`);
  if (docs.length === 0) return;

  let gramsDefault = 0;
  let cupsDefault = 0;
  let totalDualCleaned = 0;
  let totalFallbacks = 0;

  const updates: Array<{ id: string; title: string; ingredients: Ingredient[]; defaultUnitSystem: "volume" | "grams" }> = [];

  for (const entry of docs) {
    if (!Array.isArray(entry.data.ingredients)) continue;
    const { enriched, cleanedDualNames, fallbackCount } = await enrichWithOptionalGemini({
      ...entry.data,
      id: entry.id,
    });
    const sys = enriched.defaultUnitSystem ?? "volume";
    if (sys === "grams") gramsDefault += 1;
    else cupsDefault += 1;
    totalDualCleaned += cleanedDualNames;
    totalFallbacks += fallbackCount;

    updates.push({
      id: entry.id,
      title: entry.data.title || entry.id,
      ingredients: enriched.ingredients,
      defaultUnitSystem: sys,
    });

    if (isDryRun) {
      console.log(
        `  - ${entry.data.title || entry.id} -> default=${sys} (${enriched.ingredients.length} ingredients${
          cleanedDualNames ? `, ${cleanedDualNames} dual cleaned` : ""
        })`
      );
    }
  }

  console.log(
    `Summary: ${updates.length} recipes | ${gramsDefault} default to Grams | ${cupsDefault} default to Cups | ${totalDualCleaned} dual-unit names cleaned | ${totalFallbacks} fallback-density items.`
  );

  if (isDryRun) {
    console.log("[DRY RUN] No changes written to Firestore.");
    return;
  }

  const CHUNK_SIZE = 450;
  for (let i = 0; i < updates.length; i += CHUNK_SIZE) {
    const chunk = updates.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of chunk) {
      batch.update(doc(db, "recipes", item.id), {
        ingredients: item.ingredients,
        defaultUnitSystem: item.defaultUnitSystem,
      });
    }
    await batch.commit();
    console.log(`Committed batch ${Math.floor(i / CHUNK_SIZE) + 1} (${chunk.length} recipes).`);
  }

  console.log(`Done! Regenerated ${updates.length} Firestore recipe(s).`);
}

async function main() {
  if (includeStarter) {
    await regenerateStarterFile();
  }
  if (!starterOnly) {
    await regenerateFirestore();
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("Regeneration failed:", err);
  process.exit(1);
});
