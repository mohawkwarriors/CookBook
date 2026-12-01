import { parseRecipeFromUrl } from "./recipeUrlParser";

export interface GenerateRecipeOptions {
  preferences: unknown;
  geminiApiKey?: string;
  fetchImpl?: typeof fetch;
}

export interface SearchTopRecipesOptions {
  query: string;
  offset?: number;
  geminiApiKey?: string;
  serperApiKey?: string;
  fetchImpl?: typeof fetch;
}

export interface ApiActionResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

interface GeminiModelSpec {
  id: string;
  thinkingLevel?: "minimal" | "low";
  sendTemperature?: boolean;
}

const GEMINI_MODELS: GeminiModelSpec[] = [
  { id: "gemini-3.5-flash-lite", thinkingLevel: "minimal", sendTemperature: false },
  { id: "gemini-3.6-flash", thinkingLevel: "minimal", sendTemperature: false },
  { id: "gemini-3.8-flash", thinkingLevel: "low", sendTemperature: false },
  { id: "gemini-2.5-flash-lite", sendTemperature: true },
  { id: "gemini-flash-latest", sendTemperature: false },
  { id: "gemini-2.5-flash", sendTemperature: true },
];

const GEMINI_TIMEOUT_MS = 25_000;
const SERPER_TIMEOUT_MS = 10_000;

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

function stripCodeFences(text: string): string {
  let cleaned = text.trim();
  if (cleaned.includes("```")) {
    const match = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (match && match[1]) {
      cleaned = match[1].trim();
    }
  }
  return cleaned;
}

function extractJsonArray(text: string): any[] {
  const cleaned = stripCodeFences(text);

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

function extractJsonObject(text: string): Record<string, any> {
  const cleaned = stripCodeFences(text);
  try {
    const res = JSON.parse(cleaned);
    if (res && typeof res === "object" && !Array.isArray(res)) return res;
  } catch (e) {
    const startIdx = cleaned.indexOf("{");
    const endIdx = cleaned.lastIndexOf("}");
    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      const slice = cleaned.slice(startIdx, endIdx + 1);
      const res = JSON.parse(slice);
      if (res && typeof res === "object" && !Array.isArray(res)) return res;
    }
    throw e;
  }
  return {};
}

export function extractGeminiCandidateText(payload: any): string {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .filter((part: any) => !part?.thought && typeof part?.text === "string")
    .map((part: any) => part.text)
    .join("")
    .trim();
}

function isFatalKeyOrAuthError(status: number, errText: string): boolean {
  const lower = errText.toLowerCase();
  if (status === 401 || status === 403) return true;
  if (
    status === 400 &&
    (lower.includes("api_key_invalid") ||
      lower.includes("api key not valid") ||
      lower.includes("api key expired") ||
      lower.includes("api_key_service_blocked"))
  ) {
    return true;
  }
  return (
    lower.includes("permission_denied") ||
    lower.includes("referer") ||
    lower.includes("api has not been used")
  );
}

function isConfigRejectionError(status: number, errText: string): boolean {
  if (status !== 400) return false;
  const lower = errText.toLowerCase();
  return (
    lower.includes("thinkingconfig") ||
    lower.includes("thinkinglevel") ||
    lower.includes("thinking_level") ||
    lower.includes("temperature") ||
    lower.includes("unknown name") ||
    lower.includes("invalid json payload received")
  );
}

export function formatGeminiError(error: unknown): string {
  const rawMsg = error instanceof Error ? error.message : String(error || "");
  const lower = rawMsg.toLowerCase();

  if (lower.includes("503") || lower.includes("high demand") || lower.includes("unavailable")) {
    return "The recipe search service is temporarily experiencing high traffic. Please try again in a few moments.";
  }
  if (lower.includes("429") || lower.includes("quota") || lower.includes("resource_exhausted")) {
    return "Gemini API rate limit or quota reached. Please wait a moment or check your Gemini API quota in Google AI Studio.";
  }
  if (
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("api key expired")
  ) {
    return "Your GEMINI_API_KEY was rejected as invalid or expired. Please verify the key in Google AI Studio and update your secret.";
  }
  if (
    lower.includes("403") ||
    lower.includes("permission_denied") ||
    lower.includes("referer") ||
    lower.includes("api_key_service_blocked") ||
    lower.includes("api has not been used")
  ) {
    return "Gemini API access was denied (403). Ensure the Generative Language API is enabled and the key has no HTTP referrer restrictions.";
  }
  if (lower.includes("abort") || lower.includes("timeout")) {
    return "Recipe search timed out while waiting for Gemini. Please try again.";
  }
  if (lower.includes("404") || lower.includes("not_found")) {
    return "No compatible Gemini model was available for this API key (404).";
  }

  const sanitized = rawMsg
    .replace(/AIza[0-9A-Za-z_-]+/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);

  return sanitized
    ? `Could not retrieve recipes (${sanitized}). Please try again.`
    : "Could not retrieve recipes at this moment. Please try again.";
}

class FatalGeminiError extends Error {}

function resolveFetch(customFetch?: typeof fetch): typeof fetch {
  if (customFetch) {
    return (...args: Parameters<typeof fetch>) => customFetch(...args);
  }
  return (...args: Parameters<typeof fetch>) => fetch(...args);
}

async function callGeminiJson(options: {
  apiKey: string;
  prompt: string;
  responseSchema: unknown;
  temperature?: number;
  fetchImpl: typeof fetch;
}): Promise<string> {
  const fetchImpl = resolveFetch(options.fetchImpl);
  let lastErr: Error | null = null;

  for (const model of GEMINI_MODELS) {
    let stripOptionalConfig = false;

    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

      const generationConfig: Record<string, any> = {
        responseMimeType: "application/json",
        responseSchema: options.responseSchema,
      };

      if (!stripOptionalConfig) {
        if (model.sendTemperature && options.temperature !== undefined) {
          generationConfig.temperature = options.temperature;
        } else if (model.sendTemperature) {
          generationConfig.temperature = 0.2;
        }
        if (model.thinkingLevel) {
          generationConfig.thinkingConfig = { thinkingLevel: model.thinkingLevel };
        }
      }

      try {
        const res = await fetchImpl(
          `https://generativelanguage.googleapis.com/v1beta/models/${model.id}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": options.apiKey,
            },
            body: JSON.stringify({
              contents: [{ parts: [{ text: options.prompt }] }],
              generationConfig,
            }),
            signal: controller.signal,
          }
        );

        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          const errMsg = `${res.status} ${errText}`.trim();
          lastErr = new Error(errMsg);
          console.error(`Gemini API error (${model.id}):`, errMsg.slice(0, 500));

          if (isFatalKeyOrAuthError(res.status, errText)) {
            throw new FatalGeminiError(errMsg);
          }

          if (!stripOptionalConfig && isConfigRejectionError(res.status, errText)) {
            stripOptionalConfig = true;
            continue;
          }

          const lower = errMsg.toLowerCase();
          const isDemand = res.status === 503 || lower.includes("high demand") || lower.includes("unavailable");
          if (isDemand && attempt === 0) {
            await new Promise((r) => setTimeout(r, 800));
            continue;
          }
          break;
        }

        const payload = (await res.json()) as any;
        const text = extractGeminiCandidateText(payload);
        if (text) {
          return text;
        }
        lastErr = new Error(`Empty response from ${model.id}`);
        break;
      } catch (err: any) {
        if (err instanceof FatalGeminiError) {
          throw err;
        }
        lastErr = err instanceof Error ? err : new Error(String(err));
        break;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  throw lastErr || new Error("Unable to connect to AI models at this moment. Please try again.");
}

const TRUSTED_RECIPE_DOMAINS = [
  "seriouseats.com",
  "nytimes.com",
  "americastestkitchen.com",
  "cooksillustrated.com",
  "bonappetit.com",
  "gugafoods.com",
  "sousvideeverything.com",
  "simplyrecipes.com",
  "recipetineats.com",
  "allrecipes.com",
  "foodnetwork.com",
  "thekitchn.com",
  "sallysbakingaddiction.com",
  "kingarthurbaking.com",
  "epicurious.com",
  "food52.com",
];

function formatSourceFromUrl(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).hostname.replace(/^www\./i, "").toLowerCase();
    const known: Record<string, string> = {
      "seriouseats.com": "Serious Eats",
      "cooking.nytimes.com": "NYT Cooking",
      "nytimes.com": "NYT Cooking",
      "americastestkitchen.com": "America's Test Kitchen",
      "cooksillustrated.com": "Cook's Illustrated",
      "bonappetit.com": "Bon Appétit",
      "gugafoods.com": "Guga Foods",
      "sousvideeverything.com": "Guga Foods",
      "simplyrecipes.com": "Simply Recipes",
      "recipetineats.com": "RecipeTin Eats",
      "allrecipes.com": "Allrecipes",
      "foodnetwork.com": "Food Network",
      "thekitchn.com": "The Kitchn",
      "sallysbakingaddiction.com": "Sally's Baking Addiction",
      "kingarthurbaking.com": "King Arthur Baking",
      "epicurious.com": "Epicurious",
      "food52.com": "Food52",
    };
    if (known[host]) return known[host];
    const base = host.split(".")[0] || host;
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return "Web Recipe";
  }
}

async function searchTopRecipesViaSerper(options: {
  query: string;
  offset: number;
  serperApiKey: string;
  fetchImpl: typeof fetch;
}): Promise<any[]> {
  const fetchImpl = resolveFetch(options.fetchImpl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SERPER_TIMEOUT_MS);

  try {
    const page = Math.floor(Math.max(0, options.offset) / 5) + 1;
    const res = await fetchImpl("https://google.serper.dev/search", {
      method: "POST",
      headers: {
        "X-API-KEY": options.serperApiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        q: `${options.query} recipe`,
        num: 10,
        page,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      return [];
    }

    const data = (await res.json()) as {
      organic?: Array<{
        title?: string;
        link?: string;
        snippet?: string;
        rating?: number;
        ratingCount?: number;
      }>;
    };

    const organic = Array.isArray(data?.organic) ? data.organic : [];
    const candidates = organic
      .filter((item) => {
        if (!item?.link || !/^https?:\/\//i.test(item.link)) return false;
        const lower = `${item.link} ${item.title || ""} ${item.snippet || ""}`.toLowerCase();
        if (lower.includes("jamie oliver") || lower.includes("jamieoliver.com")) return false;
        return true;
      })
      .sort((a, b) => {
        const aTrusted = TRUSTED_RECIPE_DOMAINS.some((d) => a.link!.toLowerCase().includes(d)) ? 1 : 0;
        const bTrusted = TRUSTED_RECIPE_DOMAINS.some((d) => b.link!.toLowerCase().includes(d)) ? 1 : 0;
        return bTrusted - aTrusted;
      })
      .slice(0, 6);

    const parsedResults = await Promise.allSettled(
      candidates.map(async (item) => {
        const parsed = await parseRecipeFromUrl({
          url: item.link!,
          fetchImpl,
        });
        if (!parsed.ok || !parsed.recipe) return null;
        if (!parsed.recipe.ingredients?.length || !parsed.recipe.instructions?.length) return null;

        return {
          id: item.link!,
          title: parsed.recipe.title,
          source: formatSourceFromUrl(item.link!),
          rating: typeof item.rating === "number" ? item.rating : undefined,
          reviewCount:
            typeof item.ratingCount === "number" && item.ratingCount > 0
              ? `${item.ratingCount.toLocaleString()} reviews`
              : undefined,
          description: parsed.recipe.description || item.snippet || "",
          cuisine: parsed.recipe.cuisine,
          mealType: parsed.recipe.mealType,
          cookingTime: parsed.recipe.cookingTime,
          servings: parsed.recipe.servings,
          ingredients: parsed.recipe.ingredients,
          instructions: parsed.recipe.instructions,
          notes: parsed.recipe.notes,
          nutrition: parsed.recipe.nutrition,
          sourceUrl: parsed.recipe.sourceUrl || item.link!,
        };
      })
    );

    const recipes: any[] = [];
    for (const entry of parsedResults) {
      if (entry.status === "fulfilled" && entry.value) {
        recipes.push({
          ...entry.value,
          id: String(options.offset + recipes.length + 1),
        });
        if (recipes.length >= 5) break;
      }
    }
    return recipes;
  } catch (err) {
    console.warn("Serper recipe fallback failed:", err);
    return [];
  } finally {
    clearTimeout(timer);
  }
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
      fetchImpl: resolveFetch(options.fetchImpl),
    });

    const parsedJson = extractJsonObject(responseText || "{}");
    if (parsedJson.mealType === "Appetizer") {
      parsedJson.mealType = "Starter";
    }
    if (parsedJson.imageKeyword) {
      parsedJson.imageUrl = "";
      delete parsedJson.imageKeyword;
    }

    return { ok: true, status: 200, data: parsedJson };
  } catch (error: any) {
    console.error("Generate Recipe Error:", error);
    return {
      ok: false,
      status: 500,
      error: formatGeminiError(error),
    };
  }
}

function normalizeSpecificHttpUrl(raw?: string): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return "";
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    ? trimmed
    : trimmed.includes(".") && !trimmed.includes(" ")
    ? `https://${trimmed}`
    : "";
  if (!withScheme) return "";
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.pathname || parsed.pathname === "/") return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

function getPreferredDomainsForSource(source?: string): string[] {
  const lower = (source || "").toLowerCase();
  if (lower.includes("nyt") || lower.includes("new york times")) {
    return ["cooking.nytimes.com", "nytimes.com"];
  }
  if (lower.includes("test kitchen") || lower.includes("atk")) {
    return ["americastestkitchen.com"];
  }
  if (lower.includes("cook's illustrated") || lower.includes("cooks illustrated")) {
    return ["cooksillustrated.com"];
  }
  if (lower.includes("bon app")) {
    return ["bonappetit.com"];
  }
  if (lower.includes("serious eats") || lower.includes("kenji")) {
    return ["seriouseats.com", "nytimes.com", "youtube.com"];
  }
  if (lower.includes("guga") || lower.includes("sous vide everything")) {
    return ["youtube.com", "gugafoods.com", "sousvideeverything.com"];
  }
  if (lower.includes("weissman")) {
    return ["joshuaweissman.com", "youtube.com"];
  }
  if (lower.includes("alton brown")) {
    return ["altonbrown.com", "foodnetwork.com"];
  }
  if (lower.includes("ramsay")) {
    return ["gordonramsay.com", "youtube.com"];
  }
  if (lower.includes("chlebowski") || lower.includes("cook well")) {
    return ["cookwell.com", "youtube.com"];
  }
  return [];
}

async function resolveRecipeSourceUrls(options: {
  recipes: any[];
  serperApiKey?: string;
  fetchImpl: typeof fetch;
}): Promise<any[]> {
  const serperKey = options.serperApiKey?.trim();
  const baseNormalized = options.recipes.map((r) => ({
    ...r,
    sourceUrl: normalizeSpecificHttpUrl(r?.sourceUrl),
  }));

  if (!serperKey || baseNormalized.length === 0) {
    return baseNormalized;
  }

  const fetchImpl = resolveFetch(options.fetchImpl);

  const resolved = await Promise.all(
    baseNormalized.map(async (recipe) => {
      const title = typeof recipe?.title === "string" ? recipe.title.trim() : "";
      const source = typeof recipe?.source === "string" ? recipe.source.trim() : "";
      if (!title) return recipe;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      try {
        const needsRecipeWord = !/\brecipe\b/i.test(title);
        const searchQuery = [title, source, needsRecipeWord ? "recipe" : ""]
          .filter(Boolean)
          .join(" ");

        const res = await fetchImpl("https://google.serper.dev/search", {
          method: "POST",
          headers: {
            "X-API-KEY": serperKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ q: searchQuery, num: 5 }),
          signal: controller.signal,
        });

        if (!res.ok) return recipe;

        const data = (await res.json()) as {
          organic?: Array<{ link?: string; title?: string }>;
        };
        const organic = (Array.isArray(data?.organic) ? data.organic : []).filter((item) => {
          if (!item?.link || !/^https?:\/\//i.test(item.link)) return false;
          const lower = `${item.link} ${item.title || ""}`.toLowerCase();
          return !lower.includes("jamieoliver.com") && !lower.includes("jamie oliver");
        });

        if (organic.length === 0) return recipe;

        const preferredDomains = getPreferredDomainsForSource(source);
        const preferredMatch =
          preferredDomains.length > 0
            ? organic.find((item) => {
                try {
                  const host = new URL(item.link!).hostname.toLowerCase();
                  return preferredDomains.some((d) => host === d || host.endsWith(`.${d}`));
                } catch {
                  return false;
                }
              })
            : undefined;

        const nonSocialFallback = organic.find((item) => {
          try {
            const host = new URL(item.link!).hostname.toLowerCase();
            return !host.includes("pinterest.") && !host.includes("tiktok.") && !host.includes("instagram.");
          } catch {
            return true;
          }
        });

        const chosenUrl = (preferredMatch || nonSocialFallback || organic[0])?.link;
        if (chosenUrl) {
          return { ...recipe, sourceUrl: chosenUrl };
        }
        return recipe;
      } catch {
        return recipe;
      } finally {
        clearTimeout(timer);
      }
    })
  );

  return resolved;
}

export async function searchTopRecipes(
  options: SearchTopRecipesOptions
): Promise<ApiActionResult<{ recipes: any[] }>> {
  const cleanQuery = typeof options.query === "string" ? options.query.trim() : "";
  if (!cleanQuery) {
    return { ok: false, status: 400, error: "Recipe search query is required" };
  }

  const apiKey = options.geminiApiKey?.trim();
  const serperKey = options.serperApiKey?.trim();
  const fetchImpl = resolveFetch(options.fetchImpl);

  if (!apiKey && !serperKey) {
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

  let geminiError: unknown = null;

  if (apiKey) {
    try {
      const responseText = await callGeminiJson({
        apiKey,
        prompt,
        responseSchema: SEARCH_RECIPES_SCHEMA,
        temperature: 0.2,
        fetchImpl,
      });

      const recipes = extractJsonArray(responseText);

      const filteredRecipes = recipes
        .filter((r: any) => {
          const src = (r.source || "").toLowerCase();
          const ttl = (r.title || "").toLowerCase();
          const desc = (r.description || "").toLowerCase();
          return !(src.includes("jamie oliver") || ttl.includes("jamie oliver") || desc.includes("jamie oliver"));
        })
        .slice(0, 5);

      const recipesWithVerifiedUrls = await resolveRecipeSourceUrls({
        recipes: filteredRecipes,
        serperApiKey: serperKey,
        fetchImpl,
      });

      return { ok: true, status: 200, data: { recipes: recipesWithVerifiedUrls } };
    } catch (error: any) {
      geminiError = error;
      console.error("Top Recipe Search Gemini Error:", error);
    }
  }

  if (serperKey) {
    const serperRecipes = await searchTopRecipesViaSerper({
      query: cleanQuery,
      offset,
      serperApiKey: serperKey,
      fetchImpl,
    });
    if (serperRecipes.length > 0) {
      return { ok: true, status: 200, data: { recipes: serperRecipes } };
    }
  }

  return { ok: false, status: 500, error: formatGeminiError(geminiError) };
}

