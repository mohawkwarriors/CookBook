export interface GenerateRecipeOptions {
  preferences: unknown;
  geminiApiKey?: string;
  fetchImpl?: typeof fetch;
}

export interface SearchTopRecipesOptions {
  query: string;
  offset?: number;
  geminiApiKey?: string;
  fetchImpl?: typeof fetch;
}

export interface ApiActionResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

const GEMINI_MODELS = [
  "gemini-2.5-flash",
  "gemini-flash-latest",
  "gemini-2.0-flash",
];

const GEMINI_TIMEOUT_MS = 30_000;

const RECIPE_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    description: { type: "STRING" },
    cuisine: { type: "STRING" },
    mealType: { type: "STRING" },
    cookingTime: { type: "INTEGER" },
    servings: { type: "INTEGER" },
    ingredients: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING" },
          amount: { type: "NUMBER" },
          unit: { type: "STRING" },
        },
        required: ["name", "amount", "unit"],
      },
    },
    instructions: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    notes: { type: "STRING" },
    nutrition: {
      type: "OBJECT",
      properties: {
        calories: { type: "INTEGER" },
        protein: { type: "INTEGER" },
        carbs: { type: "INTEGER" },
        fat: { type: "INTEGER" },
      },
    },
    imageKeyword: { type: "STRING" },
  },
  required: [
    "title",
    "description",
    "cuisine",
    "mealType",
    "cookingTime",
    "servings",
    "ingredients",
    "instructions",
    "imageKeyword",
  ],
};

const SEARCH_RECIPES_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      id: { type: "STRING" },
      title: { type: "STRING" },
      source: { type: "STRING" },
      rating: { type: "NUMBER" },
      reviewCount: { type: "STRING" },
      description: { type: "STRING" },
      keyTechnique: { type: "STRING" },
      cuisine: { type: "STRING" },
      mealType: { type: "STRING" },
      cookingTime: { type: "INTEGER" },
      servings: { type: "INTEGER" },
      ingredients: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING" },
            amount: { type: "NUMBER" },
            unit: { type: "STRING" },
          },
          required: ["name", "amount", "unit"],
        },
      },
      instructions: {
        type: "ARRAY",
        items: { type: "STRING" },
      },
      notes: { type: "STRING" },
      nutrition: {
        type: "OBJECT",
        properties: {
          calories: { type: "INTEGER" },
          protein: { type: "INTEGER" },
          carbs: { type: "INTEGER" },
          fat: { type: "INTEGER" },
        },
      },
      sourceUrl: { type: "STRING" },
    },
    required: [
      "id",
      "title",
      "source",
      "rating",
      "reviewCount",
      "description",
      "cuisine",
      "mealType",
      "cookingTime",
      "servings",
      "ingredients",
      "instructions",
    ],
  },
};

function extractJsonArray(text: string): any[] {
  let cleaned = text.trim();
  if (cleaned.includes("```")) {
    const match = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (match && match[1]) {
      cleaned = match[1].trim();
    }
  }

  try {
    const res = JSON.parse(cleaned);
    if (Array.isArray(res)) return res;
    if (res && Array.isArray(res.recipes)) return res.recipes;
  } catch (e) {
    const startIdx = cleaned.indexOf("[");
    const endIdx = cleaned.lastIndexOf("]");
    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      const slice = cleaned.slice(startIdx, endIdx + 1);
      const res = JSON.parse(slice);
      if (Array.isArray(res)) return res;
    }
    throw e;
  }
  throw new Error("Failed to parse recipe array from response");
}

async function callGeminiJson(options: {
  apiKey: string;
  prompt: string;
  responseSchema: unknown;
  temperature?: number;
  fetchImpl: typeof fetch;
}): Promise<string> {
  let lastErr: Error | null = null;

  for (const model of GEMINI_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
      try {
        const res = await options.fetchImpl(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": options.apiKey,
            },
            body: JSON.stringify({
              contents: [{ parts: [{ text: options.prompt }] }],
              generationConfig: {
                temperature: options.temperature ?? 0.2,
                responseMimeType: "application/json",
                responseSchema: options.responseSchema,
              },
            }),
            signal: controller.signal,
          }
        );

        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          const errMsg = `${res.status} ${errText}`.trim();
          lastErr = new Error(errMsg);

          const lower = errMsg.toLowerCase();
          const isDemand = res.status === 503 || lower.includes("high demand") || lower.includes("unavailable");
          const isQuota = res.status === 429 || lower.includes("quota") || lower.includes("resource_exhausted");

          if (isDemand) {
            await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
            continue;
          }
          if (isQuota) {
            break;
          }
          break;
        }

        const payload = (await res.json()) as any;
        const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";
        if (text) {
          return text;
        }
        lastErr = new Error(`Empty response from ${model}`);
      } catch (err: any) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        break;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  throw lastErr || new Error("Unable to connect to AI models at this moment. Please try again.");
}

export async function generateRecipeFromPreferences(
  options: GenerateRecipeOptions
): Promise<ApiActionResult<Record<string, any>>> {
  if (!options.preferences) {
    return { ok: false, status: 400, error: "Preferences are required" };
  }
  const apiKey = options.geminiApiKey?.trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 500,
      error: "GEMINI_API_KEY environment variable is missing. Please configure it in your Secrets panel.",
    };
  }

  const prompt = `Act as an expert, highly creative chef. Generate a unique, delicious, and cohesive recipe based on the following preferences provided by the user in a fun game:

Preferences:
${JSON.stringify(options.preferences, null, 2)}

Instructions:
- CRITICAL DIETARY CONSTRAINT: This application strictly enforces a Halal diet. You MUST ensure the recipe generated is 100% Halal.
  1. ABSOLUTELY NO PORK or pork derivatives (bacon, ham, lard, gelatin).
  2. ABSOLUTELY NO ALCOHOL (wine, beer, liquor) with the strict exception of wine vinegars and mirin, which are permitted.
  3. If the user requests a non-halal dish, seamlessly adapt it using halal alternatives (e.g., use beef/turkey bacon instead of pork bacon, chicken broth instead of white wine) without breaking character.
- Create a catchy, appetizing title.
- Write a short, fun descriptive summary.
- Extract the cuisine type based on the prompt (e.g. Desi, Persian, Middle Eastern, Italian, Mexican, Asian, American, Mediterranean, Thai, French, Japanese, Caribbean, Other).
- Categorize the mealType as exactly one of: "Starter", "Main", "Side", "Drink", "Dessert", or "Snack".
- Estimate cookingTime in minutes (combining prep and cook time).
- Create a list of ingredients, separating each into "name", "amount" (a decimal number), and "unit".
- Write clear, step-by-step instructions.
- Add cooking tips or notes.
- Estimate the nutritional values per serving, including calories, protein (g), carbs (g), and fat (g).
- If the recipe calls for any uncommon or hard-to-find ingredients, you MUST provide a suggestion for a common substitute in the notes section (e.g. "If you can't find X, you can substitute it with Y").
- Pick a short, 1-2 word search keyword that represents the main dish (e.g., "pasta", "salad", "cake") to be used for finding a matching placeholder image.`;

  try {
    const responseText = await callGeminiJson({
      apiKey,
      prompt,
      responseSchema: RECIPE_SCHEMA,
      fetchImpl: options.fetchImpl ?? fetch,
    });

    const parsedJson = JSON.parse(responseText || "{}");
    if (parsedJson.mealType === "Appetizer") {
      parsedJson.mealType = "Starter";
    }
    if (parsedJson.imageKeyword) {
      parsedJson.imageUrl = "";
      delete parsedJson.imageKeyword;
    }

    return { ok: true, status: 200, data: parsedJson };
  } catch (error: any) {
    return {
      ok: false,
      status: 500,
      error: error?.message || "An error occurred while generating the recipe",
    };
  }
}

export async function searchTopRecipes(
  options: SearchTopRecipesOptions
): Promise<ApiActionResult<{ recipes: any[] }>> {
  const cleanQuery = typeof options.query === "string" ? options.query.trim() : "";
  if (!cleanQuery) {
    return { ok: false, status: 400, error: "Recipe search query is required" };
  }

  const apiKey = options.geminiApiKey?.trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 500,
      error: "GEMINI_API_KEY environment variable is missing. Please configure it in your Secrets panel.",
    };
  }

  const offset = typeof options.offset === "number" && options.offset > 0 ? options.offset : 0;
  const startRank = offset + 1;
  const endRank = offset + 5;

  const prompt = `You are an elite culinary researcher and world-class culinary curator.
A cook is looking for the absolute best recipe for: "${cleanQuery}".

Search culinary archives to identify the TOP 5 HIGHEST RATED, most praised, and best-reviewed recipes for "${cleanQuery}".
${offset > 0 ? `CRITICAL REQUIREMENT: The user is loading MORE results (Page ${offset / 5 + 1}). You MUST skip the top ${offset} most common recipes you usually suggest, and provide the next 5 unique highest-rated alternatives.` : ""}

CRITICAL SOURCE PRIORITIZATION:
You MUST prioritize authentic recipes from these authoritative culinary publications and master chefs whenever available for this dish:
1. NYT Cooking (New York Times Cooking)
2. America's Test Kitchen
3. Cook's Illustrated
4. Bon Appétit
5. Serious Eats
6. Joshua Weissman
7. Guga Foods
8. Alton Brown
9. J. Kenji López-Alt
10. Gordon Ramsay
11. Ethan Chlebowski

CRITICAL NEGATIVE EXCLUSION:
- ABSOLUTELY EXCLUDE Jamie Oliver. Under NO circumstances should you include any recipe from or affiliated with Jamie Oliver.

CRITICAL DIETARY RESTRICTION (Halal):
- This application strictly requires 100% Halal recipes.
1. ABSOLUTELY NO PORK or pork derivatives (bacon, ham, lard, pancetta, gelatin). If an acclaimed recipe uses them, seamlessly substitute with beef bacon, turkey bacon, halal beef/lamb/chicken, or omit.
2. ABSOLUTELY NO ALCOHOL (wine, beer, liquor) with the strict exception of wine vinegars and mirin, which are permitted. Substitute cooking wines with rich broth or grape juice + vinegar.

Return EXACTLY 5 recipes, ranked from ${startRank} to ${endRank}, as a valid JSON array matching the response schema. Categorize mealType as one of "Starter", "Main", "Side", "Drink", "Dessert", or "Snack".`;

  try {
    const responseText = await callGeminiJson({
      apiKey,
      prompt,
      responseSchema: SEARCH_RECIPES_SCHEMA,
      temperature: 0.2,
      fetchImpl: options.fetchImpl ?? fetch,
    });

    const recipes = extractJsonArray(responseText);

    const filteredRecipes = recipes.filter((r: any) => {
      const src = (r.source || "").toLowerCase();
      const ttl = (r.title || "").toLowerCase();
      const desc = (r.description || "").toLowerCase();
      return !(src.includes("jamie oliver") || ttl.includes("jamie oliver") || desc.includes("jamie oliver"));
    });

    return { ok: true, status: 200, data: { recipes: filteredRecipes.slice(0, 5) } };
  } catch (error: any) {
    const rawMsg = error?.message || "";
    let friendly = "Could not retrieve recipes at this moment. Please try again.";
    if (rawMsg.includes("503") || rawMsg.includes("high demand") || rawMsg.includes("UNAVAILABLE")) {
      friendly = "The recipe search service is temporarily experiencing high traffic. Please try again in a few moments.";
    } else if (rawMsg.includes("429") || rawMsg.includes("quota") || rawMsg.includes("RESOURCE_EXHAUSTED")) {
      friendly = "Temporary rate limit reached. Please wait a moment and try again.";
    }
    return { ok: false, status: 500, error: friendly };
  }
}
