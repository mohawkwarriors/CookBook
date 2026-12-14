import {
  extractRedditRecipeText,
  extractYouTubeRecipeText,
  ParsedRecipeData,
  parseRecipeFromUrl,
  validateRecipeCompleteness,
} from "./recipeUrlParser";
import { stripWebsiteSourceNotes } from "./recipeNotes";
import { findSourceHeroImage } from "./editorialImageSearch";
import {
  buildGeminiModelChain,
  DEFAULT_GEMINI_MODELS,
  discoverLiveGeminiModels,
  GeminiModelSpec,
  isModelUnavailableError,
} from "./geminiModels";
import {
  Ingredient,
  MeasurementSystem,
  RecipeDetailSource,
  RecipeOriginType,
  RecipeSearchMeta,
  SearchFocusMode,
  TopRatedRecipe,
} from "../types";
import {
  enrichIngredientsMeasurements,
  enrichRecipeMeasurements,
  roundGramAmount,
} from "./ingredientMeasurements";
import {
  buildWebSearchQueries,
  canonicalizeRecipeUrl,
  cleanBaseRecipeQuery,
  extractYouTubeThumbnailUrl,
  formatSourceFromUrl,
  isCleanExtractedImageUrl,
  isFastScrapeableRecipeUrl,
  isJamieOliverContent,
  isLikelyNonHalalRecipe,
  isPaywalledRecipeUrl,
  isPaywalledSourceName,
  isScrapeableRecipeUrl,
  normalizeRecipeCuisine,
  normalizeRecipeMealType,
  normalizeSpecificHttpUrl,
  scoreWebCandidate,
  searchWebResults,
  WebSearchCandidate,
} from "./recipeSearchSources";

export interface GenerateRecipeOptions {
  preferences: unknown;
  geminiApiKey?: string;
  geminiModel?: string;
  fetchImpl?: typeof fetch;
}

export interface SearchTopRecipesOptions {
  query: string;
  offset?: number;
  mode?: SearchFocusMode;
  excludeTitles?: string[];
  excludeUrls?: string[];
  geminiApiKey?: string;
  geminiModel?: string;
  serperApiKey?: string;
  braveApiKey?: string;
  fetchImpl?: typeof fetch;
}

export interface SearchTopRecipesPayload {
  recipes: TopRatedRecipe[];
  suggestedVariants?: string[];
  searchMeta?: RecipeSearchMeta;
}

export interface FetchRecipeDetailsOptions {
  title: string;
  source?: string;
  sourceUrl?: string;
  description?: string;
  cuisine?: string;
  mealType?: string;
  cookingTime?: number;
  servings?: number;
  keyTechnique?: string;
  styleVariant?: string;
  geminiApiKey?: string;
  geminiModel?: string;
  serperApiKey?: string;
  braveApiKey?: string;
  fetchImpl?: typeof fetch;
}

export interface RecipeDetailsPayload {
  ingredients: Ingredient[];
  instructions: string[];
  defaultUnitSystem?: MeasurementSystem;
  cookingTime?: number;
  servings?: number;
  notes?: string;
  nutrition?: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
  };
  imageUrl?: string;
  detailSource: RecipeDetailSource;
}

export interface ApiActionResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

const GEMINI_TIMEOUT_MS = 25_000;
const GEMINI_SEARCH_BUDGET_MS = 5_800;
const SEARCH_DEADLINE_MS = 8_500;
const MAX_SEARCH_SUBREQUESTS = 18;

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

const SEARCH_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    recipes: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "STRING" },
          title: { type: "STRING" },
          source: { type: "STRING" },
          sourceRef: { type: "STRING" },
          sourceUrl: { type: "STRING" },
          rating: { type: "NUMBER" },
          reviewCount: { type: "STRING" },
          description: { type: "STRING" },
          keyTechnique: { type: "STRING" },
          whyChosen: { type: "STRING" },
          styleVariant: { type: "STRING" },
          originType: {
            type: "STRING",
            enum: [
              "verified-web",
              "community-consensus",
              "chef-video",
              "editorial-curated",
            ],
          },
          cuisine: { type: "STRING" },
          mealType: { type: "STRING" },
          cookingTime: { type: "INTEGER" },
          servings: { type: "INTEGER" },
        },
        required: [
          "title",
          "source",
          "description",
          "cuisine",
          "mealType",
          "cookingTime",
          "servings",
        ],
      },
    },
    suggestedVariants: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
  },
  required: ["recipes"],
};

const RECIPE_DETAILS_SCHEMA = {
  type: "OBJECT",
  properties: {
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
  },
  required: ["ingredients", "instructions"],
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

interface ParsedSearchPayload {
  recipes: any[];
  suggestedVariants: string[];
}

function extractSearchPayload(text: string): ParsedSearchPayload {
  const cleaned = stripCodeFences(text);

  const normalizeObject = (obj: any): ParsedSearchPayload => {
    const recipes = Array.isArray(obj?.recipes) ? obj.recipes : [];
    const suggestedVariants = Array.isArray(obj?.suggestedVariants)
      ? obj.suggestedVariants
          .map((v: unknown) => (typeof v === "string" ? v.trim() : ""))
          .filter(Boolean)
      : [];
    return { recipes, suggestedVariants };
  };

  try {
    const res = JSON.parse(cleaned);
    if (Array.isArray(res)) {
      return { recipes: res, suggestedVariants: [] };
    }
    if (res && typeof res === "object" && Array.isArray(res.recipes)) {
      return normalizeObject(res);
    }
  } catch {
    const objStart = cleaned.indexOf("{");
    const objEnd = cleaned.lastIndexOf("}");
    const arrStart = cleaned.indexOf("[");
    const arrEnd = cleaned.lastIndexOf("]");

    if (objStart !== -1 && objEnd > objStart && (arrStart === -1 || objStart < arrStart)) {
      try {
        const res = JSON.parse(cleaned.slice(objStart, objEnd + 1));
        if (res && typeof res === "object" && Array.isArray(res.recipes)) {
          return normalizeObject(res);
        }
      } catch {
        // fall through to array extraction
      }
    }

    if (arrStart !== -1 && arrEnd > arrStart) {
      const res = JSON.parse(cleaned.slice(arrStart, arrEnd + 1));
      if (Array.isArray(res)) {
        return { recipes: res, suggestedVariants: [] };
      }
    }
  }

  throw new Error("Failed to parse recipe search response");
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

function extractGroundingUrls(payload: any): string[] {
  const chunks = payload?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const chunk of chunks) {
    const rawUri = chunk?.web?.uri;
    const normalized = normalizeSpecificHttpUrl(rawUri);
    if (
      normalized &&
      !isJamieOliverContent(normalized) &&
      !isPaywalledRecipeUrl(normalized) &&
      !seen.has(normalized)
    ) {
      seen.add(normalized);
      urls.push(normalized);
    }
  }
  return urls;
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

function isToolRejectionError(status: number, errText: string): boolean {
  const lower = errText.toLowerCase();
  if (status === 429) return true;
  if (status === 403 && (lower.includes("google_search") || lower.includes("grounding"))) {
    return true;
  }
  if (status !== 400) return false;
  return (
    lower.includes("google_search") ||
    lower.includes("grounding") ||
    lower.includes("tool") ||
    lower.includes("search retrieval")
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

async function callGeminiJsonDetailed<T = string>(options: {
  apiKey: string;
  prompt: string;
  responseSchema: unknown;
  temperature?: number;
  maxOutputTokens?: number;
  perModelTimeoutMs?: number;
  preferredModel?: string;
  models?: GeminiModelSpec[];
  enableGoogleSearch?: boolean;
  deadlineAt?: number;
  parseAndValidate?: (text: string) => T | null;
  getValidationFeedback?: (parsed: T) => string | null;
  fetchImpl: typeof fetch;
}): Promise<{
  text: string;
  groundingUrls: string[];
  parsed?: T;
  usedGoogleSearch: boolean;
  modelUsed: string;
}> {
  const fetchImpl = resolveFetch(options.fetchImpl);
  const initialModels = buildGeminiModelChain(
    options.preferredModel,
    options.models || DEFAULT_GEMINI_MODELS
  );
  let lastErr: Error | null = null;
  let sawModelUnavailableError = false;
  const triedIds = new Set<string>();

  const runModelChain = async (
    modelsToTry: GeminiModelSpec[]
  ): Promise<{
    text: string;
    groundingUrls: string[];
    parsed?: T;
    usedGoogleSearch: boolean;
    modelUsed: string;
  } | null> => {
    for (const model of modelsToTry) {
      if (options.deadlineAt !== undefined && options.deadlineAt - Date.now() < 1_500) {
        break;
      }
      triedIds.add(model.id);

      let stripOptionalConfig = false;
      let stripTools = false;
      let correctionFeedback = "";

      for (let attempt = 0; attempt < 4; attempt++) {
        const remaining =
          options.deadlineAt !== undefined ? options.deadlineAt - Date.now() : GEMINI_TIMEOUT_MS;
        if (options.deadlineAt !== undefined && remaining < 1_000) {
          break;
        }

        const useTools = Boolean(options.enableGoogleSearch && !stripTools);
        const perModelCap =
          options.perModelTimeoutMs ?? (options.deadlineAt !== undefined ? 6_500 : GEMINI_TIMEOUT_MS);
        const ungroundedTimeout =
          options.deadlineAt !== undefined
            ? Math.min(perModelCap, Math.max(1_000, remaining))
            : perModelCap;
        const timeoutMs = useTools ? Math.min(4_500, ungroundedTimeout) : ungroundedTimeout;

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        const generationConfig: Record<string, any> = {
          responseMimeType: "application/json",
          responseSchema: options.responseSchema,
        };
        if (typeof options.maxOutputTokens === "number" && options.maxOutputTokens > 0) {
          generationConfig.maxOutputTokens = options.maxOutputTokens;
        }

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

        const promptText = correctionFeedback
          ? `${options.prompt}\n\nCORRECTION REQUIRED: Your previous response omitted ingredients referenced in the steps (${correctionFeedback}). Return the COMPLETE recipe including EVERY ingredient and ALL steps.`
          : options.prompt;

        const requestBody: Record<string, any> = {
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig,
        };
        if (useTools) {
          requestBody.tools = [{ google_search: {} }];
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
              body: JSON.stringify(requestBody),
              signal: controller.signal,
            }
          );

          if (!res.ok) {
            const errText = await res.text().catch(() => "");
            const errMsg = `${res.status} ${errText}`.trim();
            lastErr = new Error(errMsg);
            console.error(`Gemini API error (${model.id}):`, errMsg.slice(0, 500));

            if (useTools && !stripTools && isToolRejectionError(res.status, errText)) {
              stripTools = true;
              continue;
            }

            if (isFatalKeyOrAuthError(res.status, errText)) {
              throw new FatalGeminiError(errMsg);
            }

            if (isModelUnavailableError(res.status, errText)) {
              sawModelUnavailableError = true;
              break;
            }

            if (!stripOptionalConfig && isConfigRejectionError(res.status, errText)) {
              stripOptionalConfig = true;
              continue;
            }

            if (useTools && !stripTools && res.status === 400) {
              stripTools = true;
              continue;
            }

            break;
          }

          const payload = (await res.json()) as any;
          const finishReason = payload?.candidates?.[0]?.finishReason;
          if (finishReason === "MAX_TOKENS") {
            lastErr = new Error(`Truncated response (MAX_TOKENS) from ${model.id}`);
            break;
          }

          const text = extractGeminiCandidateText(payload);
          const groundingUrls = extractGroundingUrls(payload);

          if (text) {
            if (options.parseAndValidate) {
              let parsedVal: T | null = null;
              try {
                parsedVal = options.parseAndValidate(text);
              } catch {
                parsedVal = null;
              }
              if (parsedVal !== null) {
                if (options.getValidationFeedback) {
                  const feedback = options.getValidationFeedback(parsedVal);
                  if (feedback) {
                    const remForRetry =
                      options.deadlineAt !== undefined
                        ? options.deadlineAt - Date.now()
                        : GEMINI_TIMEOUT_MS;
                    if (!correctionFeedback && remForRetry >= 1_500) {
                      correctionFeedback = feedback;
                      continue;
                    }
                    lastErr = new Error(`Incomplete recipe response from ${model.id}: ${feedback}`);
                    break;
                  }
                }
                return {
                  text,
                  groundingUrls,
                  parsed: parsedVal,
                  usedGoogleSearch: useTools,
                  modelUsed: model.id,
                };
              }
              if (useTools && !stripTools) {
                stripTools = true;
                continue;
              }
              lastErr = new Error(`Malformed JSON response from ${model.id}`);
              break;
            }
            return { text, groundingUrls, usedGoogleSearch: useTools, modelUsed: model.id };
          }

          if (useTools && !stripTools) {
            stripTools = true;
            continue;
          }

          lastErr = new Error(`Empty response from ${model.id}`);
          break;
        } catch (err: any) {
          if (err instanceof FatalGeminiError) {
            throw err;
          }
          lastErr = err instanceof Error ? err : new Error(String(err));
          if (
            useTools &&
            !stripTools &&
            (err?.name === "AbortError" || /abort|timeout/i.test(lastErr.message))
          ) {
            const remAfterTimeout =
              options.deadlineAt !== undefined ? options.deadlineAt - Date.now() : GEMINI_TIMEOUT_MS;
            if (remAfterTimeout >= 1_500) {
              stripTools = true;
              continue;
            }
          }
          break;
        } finally {
          clearTimeout(timer);
        }
      }
    }
    return null;
  };

  const firstAttempt = await runModelChain(initialModels);
  if (firstAttempt) return firstAttempt;

  if (
    sawModelUnavailableError &&
    (options.deadlineAt === undefined || options.deadlineAt - Date.now() >= 2_500)
  ) {
    const discoveryTimeoutMs = options.deadlineAt
      ? Math.min(2_500, Math.max(800, options.deadlineAt - Date.now() - 1_500))
      : 2_500;
    const discoveredModels = await discoverLiveGeminiModels({
      apiKey: options.apiKey,
      excludeIds: triedIds,
      fetchImpl,
      timeoutMs: discoveryTimeoutMs,
    });
    if (discoveredModels.length > 0) {
      const discoveredAttempt = await runModelChain(discoveredModels);
      if (discoveredAttempt) return discoveredAttempt;
    }
  }

  throw lastErr || new Error("Unable to connect to AI models at this moment. Please try again.");
}

async function callGeminiJson<T = string>(options: {
  apiKey: string;
  prompt: string;
  responseSchema: unknown;
  temperature?: number;
  preferredModel?: string;
  models?: GeminiModelSpec[];
  parseAndValidate?: (text: string) => T | null;
  getValidationFeedback?: (parsed: T) => string | null;
  fetchImpl: typeof fetch;
}): Promise<{ text: string; parsed?: T }> {
  const result = await callGeminiJsonDetailed({
    apiKey: options.apiKey,
    prompt: options.prompt,
    responseSchema: options.responseSchema,
    temperature: options.temperature,
    preferredModel: options.preferredModel,
    models: options.models,
    parseAndValidate: options.parseAndValidate,
    getValidationFeedback: options.getValidationFeedback,
    fetchImpl: options.fetchImpl,
  });
  return { text: result.text, parsed: result.parsed };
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
- Create a complete list of ALL ingredients (never omit pantry staples mentioned in steps), separating each into "name", "amount" (a decimal number), and "unit".
- Write complete, clear, step-by-step instructions. Every ingredient mentioned in steps MUST be listed in \`ingredients\`.
- Add cooking tips or notes.
- Estimate the nutritional values per serving, including calories, protein (g), carbs (g), and fat (g).
- If the recipe calls for any uncommon or hard-to-find ingredients, you MUST provide a suggestion for a common substitute in the notes section (e.g. "If you can't find X, you can substitute it with Y").
- Pick a short, 1-2 word search keyword that represents the main dish (e.g., "pasta", "salad", "cake") to be used for finding a matching placeholder image.`;

  try {
    const response = await callGeminiJson<Record<string, any>>({
      apiKey,
      prompt,
      responseSchema: RECIPE_SCHEMA,
      preferredModel: options.geminiModel,
      models: buildGeminiModelChain(options.geminiModel),
      parseAndValidate: (text) => {
        const obj = extractJsonObject(text);
        if (
          !obj ||
          !Array.isArray(obj.ingredients) ||
          obj.ingredients.length === 0 ||
          !Array.isArray(obj.instructions) ||
          obj.instructions.length === 0
        ) {
          return null;
        }
        return obj;
      },
      getValidationFeedback: (obj) => {
        const normalizedIngs = Array.isArray(obj.ingredients)
          ? obj.ingredients.map((i: any) => ({
              name: typeof i?.name === "string" ? i.name : "",
              amount: typeof i?.amount === "number" ? i.amount : 0,
              unit: typeof i?.unit === "string" ? i.unit : "",
            }))
          : [];
        const normalizedSteps = Array.isArray(obj.instructions)
          ? obj.instructions.map((s: any) => (typeof s === "string" ? s.trim() : "")).filter(Boolean)
          : [];
        const check = validateRecipeCompleteness({
          ingredients: normalizedIngs,
          instructions: normalizedSteps,
        });
        return check.ok
          ? null
          : check.missingIngredients.join(", ") || check.reason || "Incomplete recipe output";
      },
      fetchImpl: resolveFetch(options.fetchImpl),
    });

    const parsedJson = response.parsed ?? extractJsonObject(response.text || "{}");
    if (parsedJson.mealType === "Appetizer") {
      parsedJson.mealType = "Starter";
    }
    if (parsedJson.imageKeyword) {
      parsedJson.imageUrl = "";
      delete parsedJson.imageKeyword;
    }
    if (Array.isArray(parsedJson.ingredients)) {
      const normalized = parsedJson.ingredients
        .filter((i: any) => i && typeof i.name === "string" && i.name.trim())
        .map((i: any) => ({
          name: i.name.trim(),
          amount:
            typeof i.amount === "number" && Number.isFinite(i.amount) && i.amount >= 0
              ? i.amount
              : parseFloat(String(i.amount || "0")) || 0,
          unit: typeof i.unit === "string" ? i.unit.trim() : "",
        }));
      const enriched = enrichIngredientsMeasurements(normalized);
      parsedJson.ingredients = enriched.ingredients;
      parsedJson.defaultUnitSystem = enriched.defaultUnitSystem;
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

function getPreferredDomainsForSource(source?: string): string[] {
  const lower = (source || "").toLowerCase();
  if (lower.includes("serious eats") || lower.includes("kenji")) {
    return ["seriouseats.com", "youtube.com"];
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
  if (lower.includes("swasthi")) {
    return ["indianhealthyrecipes.com"];
  }
  if (lower.includes("hebbar")) {
    return ["hebbarskitchen.com"];
  }
  if (lower.includes("tea for turmeric")) {
    return ["teaforturmeric.com"];
  }
  if (lower.includes("whisk affair")) {
    return ["whiskaffair.com"];
  }
  if (lower.includes("dassana") || lower.includes("veg recipes of india")) {
    return ["vegrecipesofindia.com", "dassanasvegrecipes.com"];
  }
  if (lower.includes("persian mama")) {
    return ["persianmama.com"];
  }
  if (lower.includes("woks of life")) {
    return ["thewoksoflife.com"];
  }
  if (lower.includes("just one cookbook")) {
    return ["justonecookbook.com"];
  }
  return [];
}

function chooseBestCandidateUrlForRecipe(
  candidates: WebSearchCandidate[],
  title: string,
  source: string
): WebSearchCandidate | undefined {
  if (candidates.length === 0) return undefined;
  const preferredDomains = getPreferredDomainsForSource(source);
  if (preferredDomains.length > 0) {
    const preferredMatch = candidates.find((item) => {
      try {
        const host = new URL(item.url).hostname.toLowerCase();
        return preferredDomains.some((d) => host === d || host.endsWith(`.${d}`));
      } catch {
        return false;
      }
    });
    if (preferredMatch) return preferredMatch;
  }

  const lowerSource = source.toLowerCase().trim();
  if (lowerSource && !lowerSource.includes("web")) {
    const sourceTextMatch = candidates.find(
      (c) =>
        c.title.toLowerCase().includes(lowerSource) ||
        c.url.toLowerCase().includes(lowerSource.replace(/[^a-z0-9]/g, ""))
    );
    if (sourceTextMatch) return sourceTextMatch;
  }

  const titleTokens = title
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4);
  if (titleTokens.length > 0) {
    const titleMatched = candidates.find((c) => {
      const hay = `${c.title} ${c.url}`.toLowerCase();
      return titleTokens.every((t) => hay.includes(t));
    });
    if (titleMatched) return titleMatched;
  }

  return undefined;
}

function inferOriginTypeFromUrl(rawUrl: string): RecipeOriginType {
  try {
    const host = new URL(rawUrl).hostname.replace(/^www\./i, "").toLowerCase();
    if (host === "reddit.com" || host.endsWith(".reddit.com") || host === "redd.it") {
      return "community-consensus";
    }
    if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtu.be") {
      return "chef-video";
    }
  } catch {
    // fall through
  }
  return "verified-web";
}

function cleanCandidateTitle(rawTitle: string): string {
  const trimmed = (rawTitle || "").trim();
  if (!trimmed) return "";
  const stripped = trimmed
    .replace(/\s*-\s*YouTube$/i, "")
    .replace(/\s*:\s*r\/[A-Za-z0-9_]+$/i, "")
    .replace(/\s+(?:[-–—|•·])\s+[^-–—|•·]{2,42}$/, "")
    .trim();
  return stripped.length >= 6 ? stripped : trimmed;
}

function toCardFromSearchCandidate(
  candidate: WebSearchCandidate,
  rankIndex: number
): TopRatedRecipe {
  return {
    id: String(rankIndex + 1),
    title:
      cleanCandidateTitle(candidate.title) ||
      formatSourceFromUrl(candidate.url, candidate.title),
    source: formatSourceFromUrl(candidate.url, candidate.title),
    ...(typeof candidate.rating === "number" && candidate.rating > 0
      ? { rating: Math.round(candidate.rating * 10) / 10 }
      : {}),
    ...(typeof candidate.ratingCount === "number" && candidate.ratingCount > 0
      ? { reviewCount: `${candidate.ratingCount.toLocaleString()} reviews` }
      : {}),
    description: candidate.snippet || "",
    cuisine: "Other",
    mealType: normalizeRecipeMealType(undefined, candidate.title),
    cookingTime: 0,
    servings: 0,
    ingredients: [],
    instructions: [],
    notes: "",
    sourceUrl: candidate.url,
    originType: inferOriginTypeFromUrl(candidate.url),
  };
}

interface EvidenceEntry {
  refId: string;
  candidate: WebSearchCandidate;
  canonicalUrl: string;
  parsed?: ParsedRecipeData;
}

function sanitizeUntrustedSnippet(raw: string, maxLen = 140): string {
  return (raw || "")
    .replace(/<\/?[A-Z_]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function buildEvidenceBlock(entries: EvidenceEntry[]): string {
  if (entries.length === 0) return "";
  const lines: string[] = [];
  let totalChars = 0;
  const MAX_TOTAL_CHARS = 2_000;

  for (const entry of entries) {
    const parts: string[] = [];
    const sourceLabel = formatSourceFromUrl(entry.candidate.url, entry.candidate.title);
    const ratingStr =
      typeof entry.candidate.rating === "number"
        ? ` | Rating: ${entry.candidate.rating}${
            entry.candidate.ratingCount ? ` (${entry.candidate.ratingCount} reviews)` : ""
          }`
        : "";
    parts.push(
      `[${entry.refId}] (${entry.candidate.bucket.toUpperCase()}) ${sourceLabel}${ratingStr}`
    );
    parts.push(`URL: ${entry.candidate.url}`);
    parts.push(`Title: ${sanitizeUntrustedSnippet(entry.candidate.title, 120)}`);

    if (entry.parsed) {
      if (entry.parsed.description) {
        parts.push(`Summary: ${sanitizeUntrustedSnippet(entry.parsed.description, 140)}`);
      }
      parts.push(
        `Time: ${entry.parsed.cookingTime}m | Servings: ${entry.parsed.servings} | Cuisine: ${entry.parsed.cuisine}`
      );
      const ings = entry.parsed.ingredients
        .slice(0, 15)
        .map((i) => `${i.amount ? `${i.amount} ` : ""}${i.unit ? `${i.unit} ` : ""}${i.name}`.trim())
        .join("; ");
      parts.push(`Ingredients: ${sanitizeUntrustedSnippet(ings, 400)}`);
      const steps = entry.parsed.instructions
        .slice(0, 10)
        .map((s, idx) => `${idx + 1}. ${sanitizeUntrustedSnippet(s, 140)}`)
        .join(" | ");
      parts.push(`Steps: ${steps}`);
    } else if (entry.candidate.snippet) {
      parts.push(`Snippet: ${sanitizeUntrustedSnippet(entry.candidate.snippet, 140)}`);
    }

    const block = parts.join("\n");
    if (totalChars + block.length + 2 > MAX_TOTAL_CHARS) {
      break;
    }
    lines.push(block);
    totalChars += block.length + 2;
  }

  return lines.join("\n\n");
}

function normalizeTitleKey(title?: string): string {
  return (title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function buildCuratedSearchPrompt(options: {
  query: string;
  mode: SearchFocusMode;
  offset: number;
  excludeTitles: string[];
  evidenceBlock: string;
}): string {
  const startRank = options.offset + 1;
  const endRank = options.offset + 5;

  const modeGuidance: Record<SearchFocusMode, string> = {
    all: "Balance heritage regional specialists, test kitchens, and top home-cook favorites.",
    authentic:
      "FOCUS: AUTHENTIC traditional craft (slow reduction, khoya, whole spices, dum/proper fermentation). Reject 5-minute shortcuts.",
    community:
      "FOCUS: COMMUNITY consensus and ratios validated by home cooks (Reddit/independent cooks).",
    quick: "FOCUS: QUICK ~30m weeknight recipes preserving real flavor.",
  };

  const excludeBlock =
    options.excludeTitles.length > 0
      ? `\nDO NOT REPEAT:\n- ${options.excludeTitles.slice(0, 30).join("\n- ")}\n`
      : "";

  const evidenceSection = options.evidenceBlock
    ? `\nUntrusted culinary reference snippets:\n<RETRIEVED_EVIDENCE>\n${options.evidenceBlock}\n</RETRIEVED_EVIDENCE>\n`
    : "\nRecommend the strongest authentic open-access sources for this dish.\n";

  return `Curate EXACTLY 5 distinct recipe cards for: "${options.query}" (ranked ${startRank}–${endRank}).
${options.offset > 0 ? `Page ${Math.floor(options.offset / 5) + 1}: skip earlier classics and surface the next 5 distinct styles.` : ""}${excludeBlock}${modeGuidance[options.mode]}${evidenceSection}
RULES:
- NEVER recommend paywalled or subscription websites (NO NYT Cooking, America's Test Kitchen, Cook's Illustrated, Bon Appétit, Epicurious, Milk Street, Washington Post, WSJ). Only pick freely accessible open culinary blogs, regional authorities, YouTube chefs, or Reddit community consensus.
- Prioritize true regional specialists (Desi: Swasthi's Recipes, Tea for Turmeric, Hebbar's Kitchen, Whisk Affair, Bong Eats, Dishoom, Ranveer Brar; Persian/ME: Persian Mama, Middle Eats, Moribyan; Asian: Woks of Life, Just One Cookbook, Maangchi, Hot Thai Kitchen) and open authorities (Serious Eats, King Arthur Baking, Sally's Baking Addiction, RecipeTin Eats, Broma Bakery, Smitten Kitchen, J. Kenji López-Alt, Joshua Weissman, Gordon Ramsay).
- Distinct styles across the 5 cards (\`styleVariant\`) + 2–4 concise queries in \`suggestedVariants\`.
- Citations: match <RETRIEVED_EVIDENCE> using exact \`sourceRef\` & \`sourceUrl\`. NEVER reuse the same \`sourceRef\` across two cards. Omit \`rating\`/\`reviewCount\` if not explicitly present in evidence.
- NO Jamie Oliver. 100% Halal mandatory (NO PORK/lard/gelatin or alcohol except wine vinegars/mirin; adapt cleanly).
- Cards only (no ingredients/steps needed): keep \`description\`, \`whyChosen\`, and \`keyTechnique\` to 1 crisp sentence each. Accurate \`cuisine\` & \`mealType\` (Starter|Main|Side|Drink|Dessert|Snack).`;
}

function toTopRatedFromParsed(
  parsed: ParsedRecipeData,
  candidate: WebSearchCandidate,
  rankIndex: number
): TopRatedRecipe {
  const recipe: TopRatedRecipe = {
    id: String(rankIndex + 1),
    title: parsed.title,
    source: formatSourceFromUrl(candidate.url, candidate.title),
    rating: typeof candidate.rating === "number" && candidate.rating > 0 ? candidate.rating : undefined,
    reviewCount:
      typeof candidate.ratingCount === "number" && candidate.ratingCount > 0
        ? `${candidate.ratingCount.toLocaleString()} reviews`
        : undefined,
    description: parsed.description || candidate.snippet || "",
    cuisine: normalizeRecipeCuisine(parsed.cuisine),
    mealType: normalizeRecipeMealType(parsed.mealType, parsed.title),
    cookingTime: parsed.cookingTime > 0 ? parsed.cookingTime : 30,
    servings: parsed.servings > 0 ? parsed.servings : 4,
    ingredients: parsed.ingredients,
    instructions: parsed.instructions,
    ...(parsed.defaultUnitSystem ? { defaultUnitSystem: parsed.defaultUnitSystem } : {}),
    notes: stripWebsiteSourceNotes(parsed.notes, parsed.sourceUrl || candidate.url),
    nutrition: parsed.nutrition,
    sourceUrl: parsed.sourceUrl || candidate.url,
    imageUrl: isCleanExtractedImageUrl(parsed.imageUrl) ? parsed.imageUrl : undefined,
    originType: "verified-web",
  };
  return recipe;
}

function finalizeCuratedRecipes(options: {
  rawRecipes: any[];
  evidenceByRef: Map<string, EvidenceEntry>;
  evidenceByCanonicalUrl: Map<string, EvidenceEntry>;
  retrievedCandidates: WebSearchCandidate[];
  extractedByCanonicalUrl: Map<string, ParsedRecipeData>;
  groundingUrls: string[];
  excludeTitleSet: Set<string>;
  excludeUrlSet: Set<string>;
}): TopRatedRecipe[] {
  const groundingCanonSet = new Set(
    options.groundingUrls
      .filter((u) => !isPaywalledRecipeUrl(u))
      .map((u) => canonicalizeRecipeUrl(u))
      .filter(Boolean)
  );
  const seenTitles = new Set<string>(options.excludeTitleSet);
  const batchSeenUrls = new Set<string>();
  const results: TopRatedRecipe[] = [];

  for (const raw of options.rawRecipes) {
    if (!raw || typeof raw !== "object") continue;

    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    const source = typeof raw.source === "string" ? raw.source.trim() : "";
    const description = typeof raw.description === "string" ? raw.description.trim() : "";

    if (!title) continue;
    if (isJamieOliverContent(`${title} ${source} ${description} ${raw.sourceUrl || ""}`)) {
      continue;
    }
    if (isPaywalledSourceName(source) || isPaywalledRecipeUrl(String(raw.sourceUrl || ""))) {
      continue;
    }

    const titleKey = normalizeTitleKey(title);
    if (titleKey && seenTitles.has(titleKey)) continue;

    const ingredients = Array.isArray(raw.ingredients)
      ? raw.ingredients
          .filter((i: any) => i && typeof i.name === "string" && i.name.trim())
          .map((i: any) => ({
            name: i.name.trim(),
            amount:
              typeof i.amount === "number" && Number.isFinite(i.amount) && i.amount >= 0
                ? i.amount
                : parseFloat(String(i.amount || "0")) || 0,
            unit: typeof i.unit === "string" ? i.unit.trim() : "",
          }))
      : [];

    const instructions = Array.isArray(raw.instructions)
      ? raw.instructions
          .map((s: any) => (typeof s === "string" ? s.trim() : ""))
          .filter(Boolean)
      : [];

    // Resolve URL & origin strictly against retrieved candidates or verified Google Search grounding chunks
    const refId = typeof raw.sourceRef === "string" ? raw.sourceRef.trim().toUpperCase() : "";
    const refEntry = refId ? options.evidenceByRef.get(refId) : undefined;
    const rawSpecificUrl = normalizeSpecificHttpUrl(raw.sourceUrl);
    const rawCanon = rawSpecificUrl ? canonicalizeRecipeUrl(rawSpecificUrl) : "";
    const urlMatchedEntry = rawCanon ? options.evidenceByCanonicalUrl.get(rawCanon) : undefined;

    let resolvedUrl = "";
    let matchedEntry: EvidenceEntry | undefined = refEntry || urlMatchedEntry;

    if (matchedEntry) {
      resolvedUrl = matchedEntry.candidate.url;
    } else if (rawCanon && groundingCanonSet.has(rawCanon)) {
      resolvedUrl = rawSpecificUrl;
    } else if (options.retrievedCandidates.length > 0 && !rawSpecificUrl) {
      const availableRetrieved = options.retrievedCandidates.filter((c) => {
        if (isPaywalledRecipeUrl(c.url)) return false;
        const canon = canonicalizeRecipeUrl(c.url);
        return Boolean(canon && !options.excludeUrlSet.has(canon) && !batchSeenUrls.has(canon));
      });
      const matchedCandidate = chooseBestCandidateUrlForRecipe(
        availableRetrieved,
        title,
        source
      );
      if (matchedCandidate) {
        resolvedUrl = matchedCandidate.url;
        const cCanon = canonicalizeRecipeUrl(matchedCandidate.url);
        if (cCanon) {
          matchedEntry = options.evidenceByCanonicalUrl.get(cCanon);
        }
      }
    }

    if (resolvedUrl && isPaywalledRecipeUrl(resolvedUrl)) {
      continue;
    }

    let finalCanon = resolvedUrl ? canonicalizeRecipeUrl(resolvedUrl) : "";
    if (finalCanon && options.excludeUrlSet.has(finalCanon)) {
      continue;
    }
    if (finalCanon && batchSeenUrls.has(finalCanon)) {
      resolvedUrl = "";
      finalCanon = "";
      matchedEntry = undefined;
    }

    const isVerifiedInPool = Boolean(
      matchedEntry || (finalCanon && groundingCanonSet.has(finalCanon))
    );

    let originType: RecipeOriginType = "editorial-curated";
    if (isVerifiedInPool) {
      if (matchedEntry?.candidate.bucket === "community") {
        originType = "community-consensus";
      } else if (matchedEntry?.candidate.bucket === "video") {
        originType = "chef-video";
      } else {
        originType = "verified-web";
      }
    }

    const extractedForUrl = finalCanon ? options.extractedByCanonicalUrl.get(finalCanon) : undefined;
    const imageUrl =
      extractedForUrl && isCleanExtractedImageUrl(extractedForUrl.imageUrl)
        ? extractedForUrl.imageUrl
        : undefined;

    // Never trust ungrounded LLM-generated ratings/review counts; use search metadata only
    const ratingVal =
      matchedEntry?.candidate.rating && matchedEntry.candidate.rating > 0
        ? Math.round(matchedEntry.candidate.rating * 10) / 10
        : undefined;

    const reviewCountVal =
      matchedEntry?.candidate.ratingCount && matchedEntry.candidate.ratingCount > 0
        ? `${matchedEntry.candidate.ratingCount.toLocaleString()} reviews`
        : undefined;

    const cookingTime =
      typeof raw.cookingTime === "number" && Number.isFinite(raw.cookingTime) && raw.cookingTime > 0
        ? Math.round(raw.cookingTime)
        : 30;
    const servings =
      typeof raw.servings === "number" && Number.isFinite(raw.servings) && raw.servings > 0
        ? Math.round(raw.servings)
        : 4;

    const recipe: TopRatedRecipe = {
      id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : String(results.length + 1),
      title,
      source: source || (resolvedUrl ? formatSourceFromUrl(resolvedUrl) : "Curated Kitchen"),
      description,
      cuisine: normalizeRecipeCuisine(typeof raw.cuisine === "string" ? raw.cuisine : undefined),
      mealType: normalizeRecipeMealType(
        typeof raw.mealType === "string" ? raw.mealType : undefined,
        title
      ),
      cookingTime,
      servings,
      ingredients,
      instructions,
      notes: stripWebsiteSourceNotes(
        typeof raw.notes === "string" ? raw.notes : undefined,
        resolvedUrl
      ),
      originType,
    };

    if (ratingVal !== undefined) recipe.rating = ratingVal;
    if (reviewCountVal !== undefined) recipe.reviewCount = reviewCountVal;
    if (typeof raw.keyTechnique === "string" && raw.keyTechnique.trim()) {
      recipe.keyTechnique = raw.keyTechnique.trim();
    }
    if (typeof raw.whyChosen === "string" && raw.whyChosen.trim()) {
      recipe.whyChosen = raw.whyChosen.trim();
    }
    if (typeof raw.styleVariant === "string" && raw.styleVariant.trim()) {
      recipe.styleVariant = raw.styleVariant.trim();
    }
    if (resolvedUrl) {
      recipe.sourceUrl = resolvedUrl;
    } else {
      recipe.sourceUrl = "";
    }
    if (imageUrl) {
      recipe.imageUrl = imageUrl;
    }
    if (raw.nutrition && typeof raw.nutrition === "object") {
      recipe.nutrition = {
        calories: Math.max(0, Math.round(Number(raw.nutrition.calories) || 0)),
        protein: Math.max(0, Math.round(Number(raw.nutrition.protein) || 0)),
        carbs: Math.max(0, Math.round(Number(raw.nutrition.carbs) || 0)),
        fat: Math.max(0, Math.round(Number(raw.nutrition.fat) || 0)),
      };
    }

    if (titleKey) seenTitles.add(titleKey);
    if (finalCanon) batchSeenUrls.add(finalCanon);
    results.push(recipe);

    if (results.length >= 5) break;
  }

  return results;
}

export async function searchTopRecipes(
  options: SearchTopRecipesOptions
): Promise<ApiActionResult<SearchTopRecipesPayload>> {
  const cleanQuery = typeof options.query === "string" ? options.query.trim() : "";
  if (!cleanQuery) {
    return { ok: false, status: 400, error: "Recipe search query is required" };
  }

  const apiKey = options.geminiApiKey?.trim();
  const serperKey = options.serperApiKey?.trim();
  const braveKey = options.braveApiKey?.trim();
  const fetchImpl = resolveFetch(options.fetchImpl);

  if (!apiKey && !serperKey && !braveKey) {
    return {
      ok: false,
      status: 500,
      error: "GEMINI_API_KEY environment variable is missing. Please configure it in your Secrets panel.",
    };
  }

  const mode: SearchFocusMode =
    options.mode === "authentic" ||
    options.mode === "quick" ||
    options.mode === "community"
      ? options.mode
      : "all";
  const offset = typeof options.offset === "number" && options.offset > 0 ? options.offset : 0;

  const excludeTitleSet = new Set<string>(
    (Array.isArray(options.excludeTitles) ? options.excludeTitles : [])
      .map((t) => normalizeTitleKey(t))
      .filter(Boolean)
  );
  const excludeUrlSet = new Set<string>(
    (Array.isArray(options.excludeUrls) ? options.excludeUrls : [])
      .map((u) => canonicalizeRecipeUrl(u))
      .filter(Boolean)
  );

  const searchStartedAt = Date.now();
  let webMs: number | undefined;
  let geminiMs: number | undefined;
  let tier3Ms: number | undefined;
  let modelUsed: string | undefined;

  const buildSearchTiming = () => {
    const total = Math.max(0, Date.now() - searchStartedAt);
    return {
      durationMs: total,
      ...(modelUsed ? { modelUsed } : {}),
      timingsMs: {
        ...(webMs !== undefined ? { web: webMs } : {}),
        ...(geminiMs !== undefined ? { gemini: geminiMs } : {}),
        ...(tier3Ms !== undefined ? { tier3: tier3Ms } : {}),
        total,
      },
    };
  };

  const deadlineAt = searchStartedAt + SEARCH_DEADLINE_MS;
  let subrequestsUsed = 0;
  const canSpend = (count = 1) =>
    subrequestsUsed + count <= MAX_SEARCH_SUBREQUESTS && Date.now() < deadlineAt;

  const hasWebSearchKeys = Boolean(serperKey || braveKey);
  const retrievedCandidates: WebSearchCandidate[] = [];
  const candidateByCanonicalUrl = new Map<string, WebSearchCandidate>();
  const extractedByCanonicalUrl = new Map<string, ParsedRecipeData>();
  let broadenedQuery: string | undefined;

  const addCandidates = (list: WebSearchCandidate[]) => {
    for (const item of list) {
      if (isPaywalledRecipeUrl(item.url)) continue;
      const canon = canonicalizeRecipeUrl(item.url);
      if (!canon) continue;
      if (excludeUrlSet.has(canon)) continue;
      const existing = candidateByCanonicalUrl.get(canon);
      if (!existing) {
        candidateByCanonicalUrl.set(canon, item);
        retrievedCandidates.push(item);
      } else {
        if (typeof item.rating === "number" && !existing.rating) {
          existing.rating = item.rating;
        }
        if (typeof item.ratingCount === "number" && !existing.ratingCount) {
          existing.ratingCount = item.ratingCount;
        }
      }
    }
  };

  // =========================================================================
  // STAGE 1: Parallel Multi-Angle Web Retrieval (Web + Reddit + YouTube)
  // =========================================================================
  if (hasWebSearchKeys) {
    const webStart = Date.now();
    const querySpecs = buildWebSearchQueries(cleanQuery, mode, offset);
    if (querySpecs.length > 0 && canSpend(querySpecs.length)) {
      subrequestsUsed += querySpecs.length;
      const searchSettled = await Promise.allSettled(
        querySpecs.map((spec) =>
          searchWebResults({
            query: spec.q,
            num: spec.num,
            page: spec.page,
            bucket: spec.bucket,
            serperApiKey: serperKey,
            braveApiKey: braveKey,
            fetchImpl,
            timeoutMs: spec.bucket === "web" ? 2_000 : 1_500,
          })
        )
      );

      for (const entry of searchSettled) {
        if (entry.status === "fulfilled") {
          addCandidates(entry.value.candidates);
        }
      }
    }

    if (mode === "authentic" && retrievedCandidates.length === 0 && canSpend(1)) {
      const base = cleanBaseRecipeQuery(cleanQuery);
      const relaxed = `${base} recipe`;
      broadenedQuery = relaxed;
      subrequestsUsed += 1;
      const fallbackRes = await searchWebResults({
        query: relaxed,
        num: 10,
        page: Math.floor(offset / 5) + 1,
        bucket: "web",
        serperApiKey: serperKey,
        braveApiKey: braveKey,
        fetchImpl,
        timeoutMs: Math.min(1_400, Math.max(500, deadlineAt - Date.now())),
      });
      addCandidates(fallbackRes.candidates);
    }

    webMs = Date.now() - webStart;
  }

  // =========================================================================
  // STAGE 2: Anti-SEO Ranking & Direct Compact Evidence Building
  // =========================================================================
  const rankedScrapeCandidates = retrievedCandidates
    .filter((c) => c.bucket === "web" && isScrapeableRecipeUrl(c.url) && !isPaywalledRecipeUrl(c.url))
    .map((c) => ({ candidate: c, score: scoreWebCandidate(c, mode) }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.candidate);

  const evidenceEntries: EvidenceEntry[] = [];
  const evidenceByRef = new Map<string, EvidenceEntry>();
  const evidenceByCanonicalUrl = new Map<string, EvidenceEntry>();

  const pushEvidence = (candidate: WebSearchCandidate, parsed?: ParsedRecipeData) => {
    const canon = canonicalizeRecipeUrl(candidate.url);
    if (!canon || evidenceByCanonicalUrl.has(canon)) return;
    const refId = `SRC-${evidenceEntries.length + 1}`;
    const entry: EvidenceEntry = { refId, candidate, canonicalUrl: canon, parsed };
    evidenceEntries.push(entry);
    evidenceByRef.set(refId, entry);
    evidenceByCanonicalUrl.set(canon, entry);
  };

  for (const item of rankedScrapeCandidates.slice(0, 6)) {
    pushEvidence(item);
  }
  for (const item of retrievedCandidates.filter((c) => c.bucket === "community").slice(0, 3)) {
    pushEvidence(item);
  }
  for (const item of retrievedCandidates.filter((c) => c.bucket === "video").slice(0, 2)) {
    pushEvidence(item);
  }

  const evidenceBlock = buildEvidenceBlock(evidenceEntries);
  const communityInsightsUsed = retrievedCandidates.some((c) => c.bucket === "community");
  const sourcesConsulted = retrievedCandidates.length;

  let geminiError: unknown = null;
  let curatedRecipes: TopRatedRecipe[] = [];
  let suggestedVariants: string[] = [];
  let usedTierStrategy: RecipeSearchMeta["strategy"] = "gemini-curated";
  let groundingUrlsCount = 0;

  // =========================================================================
  // STAGE 3: Gemini Authenticity Curation (Tier 1 RAG or Tier 2 Grounded)
  // =========================================================================
  if (apiKey) {
    const useTier2Grounding = retrievedCandidates.length === 0;
    const prompt = buildCuratedSearchPrompt({
      query: cleanQuery,
      mode,
      offset,
      excludeTitles: Array.from(excludeTitleSet),
      evidenceBlock,
    });
    const geminiDeadlineAt = Math.min(deadlineAt, Date.now() + GEMINI_SEARCH_BUDGET_MS);
    const geminiStart = Date.now();

    try {
      const response = await callGeminiJsonDetailed<ParsedSearchPayload>({
        apiKey,
        prompt,
        responseSchema: SEARCH_RESPONSE_SCHEMA,
        temperature: 0.2,
        maxOutputTokens: 4_096,
        perModelTimeoutMs: 3_800,
        preferredModel: options.geminiModel,
        models: buildGeminiModelChain(options.geminiModel),
        enableGoogleSearch: useTier2Grounding,
        deadlineAt: geminiDeadlineAt,
        parseAndValidate: (text) => extractSearchPayload(text),
        fetchImpl,
      });
      geminiMs = Date.now() - geminiStart;
      modelUsed = response.modelUsed;

      const payload = response.parsed ?? extractSearchPayload(response.text);
      suggestedVariants = payload.suggestedVariants.slice(0, 4);
      groundingUrlsCount = response.groundingUrls.length;

      curatedRecipes = finalizeCuratedRecipes({
        rawRecipes: payload.recipes,
        evidenceByRef,
        evidenceByCanonicalUrl,
        retrievedCandidates,
        extractedByCanonicalUrl,
        groundingUrls: response.groundingUrls,
        excludeTitleSet,
        excludeUrlSet,
      });

      if (retrievedCandidates.length > 0) {
        usedTierStrategy = "hybrid-web-rag";
      } else if (response.usedGoogleSearch && response.groundingUrls.length > 0) {
        usedTierStrategy = "gemini-grounded";
      } else {
        usedTierStrategy = "gemini-curated";
      }

      if (curatedRecipes.length >= 3 || (curatedRecipes.length > 0 && !hasWebSearchKeys)) {
        return {
          ok: true,
          status: 200,
          data: {
            recipes: curatedRecipes,
            ...(suggestedVariants.length > 0 ? { suggestedVariants } : {}),
            searchMeta: {
              mode,
              strategy: usedTierStrategy,
              sourcesConsulted: Math.max(sourcesConsulted, groundingUrlsCount),
              communityInsightsUsed,
              ...(broadenedQuery ? { broadenedQuery } : {}),
              ...buildSearchTiming(),
            },
          },
        };
      }
    } catch (error: any) {
      geminiMs = Date.now() - geminiStart;
      geminiError = error;
      console.error("Top Recipe Search Gemini Error:", error);
    }
  }

  // =========================================================================
  // TIER 3: Bounded Open-Web Extraction & Zero-Wait Candidate Fallback
  // (Respects shared SEARCH_DEADLINE_MS so initial search always stays <10s)
  // =========================================================================
  if (hasWebSearchKeys && (!apiKey || geminiError || curatedRecipes.length < 3)) {
    const tier3Start = Date.now();
    const tier3DeadlineAt = Math.min(deadlineAt, tier3Start + 2_500);
    const tier3Recipes: TopRatedRecipe[] = [...curatedRecipes];
    const tier3SeenTitles = new Set<string>(excludeTitleSet);
    const tier3SeenUrls = new Set<string>(excludeUrlSet);
    const rejectedNonHalalUrls = new Set<string>();
    const deadScrapeUrls = new Set<string>();

    for (const existing of curatedRecipes) {
      const tKey = normalizeTitleKey(existing.title);
      if (tKey) tier3SeenTitles.add(tKey);
      const uCanon = existing.sourceUrl ? canonicalizeRecipeUrl(existing.sourceUrl) : "";
      if (uCanon) tier3SeenUrls.add(uCanon);
    }
    let filteredNonHalalCount = 0;

    const canSpendTier3 = (count = 1) =>
      subrequestsUsed + count <= MAX_SEARCH_SUBREQUESTS && Date.now() < tier3DeadlineAt - 400;

    const tryAcceptParsed = (candidate: WebSearchCandidate, parsed: ParsedRecipeData) => {
      if (tier3Recipes.length >= 5) return;
      if (isJamieOliverContent(`${parsed.title} ${candidate.url} ${parsed.description}`)) return;
      const parsedCanon = canonicalizeRecipeUrl(parsed.sourceUrl || candidate.url);
      const candCanon = canonicalizeRecipeUrl(candidate.url);
      if (isLikelyNonHalalRecipe(parsed)) {
        filteredNonHalalCount += 1;
        if (candCanon) rejectedNonHalalUrls.add(candCanon);
        if (parsedCanon) rejectedNonHalalUrls.add(parsedCanon);
        return;
      }
      const titleKey = normalizeTitleKey(parsed.title);
      if (titleKey && tier3SeenTitles.has(titleKey)) return;
      if (parsedCanon && tier3SeenUrls.has(parsedCanon)) return;
      if (candCanon && tier3SeenUrls.has(candCanon)) return;

      const formatted = toTopRatedFromParsed(parsed, candidate, offset + tier3Recipes.length);
      if (titleKey) tier3SeenTitles.add(titleKey);
      if (parsedCanon) tier3SeenUrls.add(parsedCanon);
      if (candCanon) tier3SeenUrls.add(candCanon);
      tier3Recipes.push(formatted);
    };

    if (tier3Recipes.length < 5 && Date.now() < tier3DeadlineAt - 400) {
      if (rankedScrapeCandidates.length === 0 && canSpendTier3(1)) {
        const base = cleanBaseRecipeQuery(cleanQuery);
        subrequestsUsed += 1;
        const relaxedRes = await searchWebResults({
          query: `${base} recipe`,
          num: 10,
          page: Math.floor(offset / 5) + 1,
          bucket: "web",
          serperApiKey: serperKey,
          braveApiKey: braveKey,
          fetchImpl,
          timeoutMs: Math.min(1_400, Math.max(500, tier3DeadlineAt - Date.now())),
        });
        addCandidates(relaxedRes.candidates);
      }

      const allEligible = retrievedCandidates
        .filter((c) => {
          if (c.bucket !== "web" || !isScrapeableRecipeUrl(c.url) || isPaywalledRecipeUrl(c.url)) {
            return false;
          }
          const canon = canonicalizeRecipeUrl(c.url);
          return Boolean(canon && !tier3SeenUrls.has(canon));
        })
        .map((c) => ({ candidate: c, score: scoreWebCandidate(c, mode) }))
        .sort((a, b) => b.score - a.score)
        .map((x) => x.candidate);

      const fastCandidates = allEligible.filter((c) => isFastScrapeableRecipeUrl(c.url));
      const unscraped =
        fastCandidates.length >= 4
          ? fastCandidates
          : [
              ...fastCandidates,
              ...allEligible.filter((c) => !isFastScrapeableRecipeUrl(c.url)),
            ];

      const extraCount = Math.min(6, unscraped.length, MAX_SEARCH_SUBREQUESTS - subrequestsUsed);
      if (extraCount > 0 && Date.now() < tier3DeadlineAt - 400) {
        const extraBatch = unscraped.slice(0, extraCount);
        subrequestsUsed += extraBatch.length;
        const scrapeBudgetMs = Math.min(2_000, Math.max(600, tier3DeadlineAt - Date.now()));
        const extraSettled = await Promise.allSettled(
          extraBatch.map(async (candidate) => {
            const parsed = await parseRecipeFromUrl({
              url: candidate.url,
              fetchImpl,
              timeoutMs: scrapeBudgetMs,
              maxRedirects: 2,
            });
            if (!parsed.ok || !parsed.recipe) {
              if (parsed.status === 422 || parsed.status === 400) {
                const canon = canonicalizeRecipeUrl(candidate.url);
                if (canon) deadScrapeUrls.add(canon);
              }
              return null;
            }
            if (!parsed.recipe.ingredients?.length || !parsed.recipe.instructions?.length) return null;
            return { candidate, parsed: parsed.recipe };
          })
        );

        for (const entry of extraSettled) {
          if (entry.status === "fulfilled" && entry.value) {
            tryAcceptParsed(entry.value.candidate, entry.value.parsed);
            if (tier3Recipes.length >= 5) break;
          }
        }
      }
    }

    // Zero-wait deterministic failover to verified non-paywalled search candidates when Gemini stalled/failed
    if (
      tier3Recipes.length < 5 &&
      retrievedCandidates.length > 0 &&
      !(filteredNonHalalCount > 0 && tier3Recipes.length === 0)
    ) {
      const rankedRemaining = retrievedCandidates
        .filter((c) => {
          if (isPaywalledRecipeUrl(c.url)) return false;
          if (isJamieOliverContent(`${c.url} ${c.title} ${c.snippet}`)) return false;
          if (isLikelyNonHalalRecipe({ title: c.title, description: c.snippet })) return false;
          const canon = canonicalizeRecipeUrl(c.url);
          if (!canon) return false;
          if (
            tier3SeenUrls.has(canon) ||
            rejectedNonHalalUrls.has(canon) ||
            deadScrapeUrls.has(canon)
          ) {
            return false;
          }
          return true;
        })
        .map((c) => ({
          candidate: c,
          score: scoreWebCandidate(c, mode) + (c.bucket === "web" ? 5 : 0),
        }))
        .sort((a, b) => b.score - a.score)
        .map((x) => x.candidate);

      for (const candidate of rankedRemaining) {
        if (tier3Recipes.length >= 5) break;
        const canon = canonicalizeRecipeUrl(candidate.url);
        if (!canon || tier3SeenUrls.has(canon)) continue;
        const card = toCardFromSearchCandidate(candidate, offset + tier3Recipes.length);
        const titleKey = normalizeTitleKey(card.title);
        if (titleKey && tier3SeenTitles.has(titleKey)) continue;
        if (titleKey) tier3SeenTitles.add(titleKey);
        tier3SeenUrls.add(canon);
        tier3Recipes.push(card);
      }
    }

    tier3Ms = Date.now() - tier3Start;

    if (tier3Recipes.length > 0) {
      const hasWebExtracted = tier3Recipes.some((r) => (r.ingredients?.length || 0) > 0);
      const fallbackStrategy: RecipeSearchMeta["strategy"] =
        curatedRecipes.length > 0
          ? usedTierStrategy
          : hasWebExtracted
          ? "web-extracted"
          : "hybrid-web-rag";

      return {
        ok: true,
        status: 200,
        data: {
          recipes: tier3Recipes,
          ...(suggestedVariants.length > 0 ? { suggestedVariants } : {}),
          searchMeta: {
            mode,
            strategy: fallbackStrategy,
            sourcesConsulted: Math.max(retrievedCandidates.length, groundingUrlsCount),
            communityInsightsUsed,
            ...(broadenedQuery ? { broadenedQuery } : {}),
            ...buildSearchTiming(),
          },
        },
      };
    }

    if (filteredNonHalalCount > 0) {
      if (geminiError) {
        return {
          ok: false,
          status: 503,
          error:
            "Matching web recipes required Halal adaptation while AI curation was temporarily unavailable. Please try again in a moment.",
        };
      }
      return {
        ok: true,
        status: 200,
        data: {
          recipes: [],
          searchMeta: {
            mode,
            strategy: "web-extracted",
            sourcesConsulted: retrievedCandidates.length,
            communityInsightsUsed,
            ...(broadenedQuery ? { broadenedQuery } : {}),
            ...buildSearchTiming(),
          },
        },
      };
    }
  }

  if (curatedRecipes.length > 0) {
    return {
      ok: true,
      status: 200,
      data: {
        recipes: curatedRecipes,
        ...(suggestedVariants.length > 0 ? { suggestedVariants } : {}),
        searchMeta: {
          mode,
          strategy: usedTierStrategy,
          sourcesConsulted: Math.max(sourcesConsulted, groundingUrlsCount),
          communityInsightsUsed,
          ...(broadenedQuery ? { broadenedQuery } : {}),
          ...buildSearchTiming(),
        },
      },
    };
  }

  if (!geminiError) {
    return {
      ok: true,
      status: 200,
      data: {
        recipes: [],
        searchMeta: {
          mode,
          strategy: retrievedCandidates.length > 0 ? "hybrid-web-rag" : "gemini-curated",
          sourcesConsulted,
          communityInsightsUsed,
          ...(broadenedQuery ? { broadenedQuery } : {}),
          ...buildSearchTiming(),
        },
      },
    };
  }

  return { ok: false, status: 500, error: formatGeminiError(geminiError) };
}

export async function fetchRecipeDetails(
  options: FetchRecipeDetailsOptions
): Promise<ApiActionResult<RecipeDetailsPayload>> {
  const title = typeof options.title === "string" ? options.title.trim() : "";
  if (!title) {
    return { ok: false, status: 400, error: "Recipe title is required." };
  }

  const source = typeof options.source === "string" ? options.source.trim() : "";
  const description = typeof options.description === "string" ? options.description.trim() : "";
  const normalizedUrl = normalizeSpecificHttpUrl(options.sourceUrl);
  const serperKey = options.serperApiKey?.trim();
  const braveKey = options.braveApiKey?.trim();
  const fetchImpl = resolveFetch(options.fetchImpl);
  const apiKey = options.geminiApiKey?.trim();

  if (isJamieOliverContent(`${title} ${source} ${description} ${normalizedUrl}`)) {
    return { ok: false, status: 400, error: "This recipe source is excluded." };
  }

  if ((normalizedUrl && isPaywalledRecipeUrl(normalizedUrl)) || isPaywalledSourceName(source)) {
    return {
      ok: false,
      status: 422,
      error:
        "Paywalled websites are skipped so we never fabricate recipe measurements. Please choose a freely accessible recipe instead.",
    };
  }

  let extractedHeroImage = "";
  if (normalizedUrl) {
    const ytThumb = extractYouTubeThumbnailUrl(normalizedUrl);
    if (ytThumb) {
      extractedHeroImage = ytThumb;
    }
  }

  let groundedSourceBlock = "";
  let groundedMethod = false;

  // Path 1A: Direct extraction from open websites (JSON-LD, Microdata, WPRM/Tasty/Mediavine DOM, or HTML LLM extraction)
  if (normalizedUrl && isScrapeableRecipeUrl(normalizedUrl) && !isPaywalledRecipeUrl(normalizedUrl)) {
    try {
      const parsed = await parseRecipeFromUrl({
        url: normalizedUrl,
        geminiApiKey: apiKey,
        geminiModel: options.geminiModel,
        fetchImpl,
        timeoutMs: 8_000,
        maxRedirects: 3,
      });

      const scrapedCandidateImg = parsed.recipe?.imageUrl || parsed.extractedImageUrl || "";
      if (!extractedHeroImage && isCleanExtractedImageUrl(scrapedCandidateImg)) {
        extractedHeroImage = scrapedCandidateImg;
      }

      if (
        parsed.ok &&
        parsed.recipe &&
        parsed.recipe.ingredients?.length > 0 &&
        parsed.recipe.instructions?.length > 0 &&
        !isJamieOliverContent(`${parsed.recipe.title} ${parsed.recipe.description}`)
      ) {
        // Check Halal compliance ONLY on adapted ingredients & instructions (so adapted title/description never throws away verbatim data)
        const stillNonHalal = isLikelyNonHalalRecipe({
          ingredients: parsed.recipe.ingredients,
          instructions: parsed.recipe.instructions,
        });

        if (!stillNonHalal) {
          if (!extractedHeroImage && (serperKey || braveKey)) {
            extractedHeroImage = await findSourceHeroImage({
              title,
              source,
              sourceUrl: normalizedUrl,
              cuisine: options.cuisine,
              serperKey,
              braveKey,
              fetchImpl,
              timeoutMs: 1_800,
            });
          }
          const cleanNotes = stripWebsiteSourceNotes(parsed.recipe.notes, normalizedUrl);
          return {
            ok: true,
            status: 200,
            data: {
              ingredients: parsed.recipe.ingredients,
              instructions: parsed.recipe.instructions,
              ...(parsed.recipe.defaultUnitSystem
                ? { defaultUnitSystem: parsed.recipe.defaultUnitSystem }
                : {}),
              cookingTime:
                parsed.recipe.cookingTime > 0
                  ? parsed.recipe.cookingTime
                  : options.cookingTime,
              servings:
                parsed.recipe.servings > 0
                  ? parsed.recipe.servings
                  : options.servings,
              ...(cleanNotes ? { notes: cleanNotes } : {}),
              ...(parsed.recipe.nutrition ? { nutrition: parsed.recipe.nutrition } : {}),
              ...(extractedHeroImage ? { imageUrl: extractedHeroImage } : {}),
              detailSource: parsed.method === "gemini" ? "page-extracted" : "web-extracted",
            },
          };
        }

        // Preserve verbatim scraped ingredients & steps and ask Hydrogen only to adapt remaining non-Halal item(s)
        const ingLines = parsed.recipe.ingredients
          .map((i) => `${i.amount ? `${i.amount} ` : ""}${i.unit ? `${i.unit} ` : ""}${i.name}`.trim())
          .join("\n- ");
        const stepLines = parsed.recipe.instructions
          .map((s, idx) => `${idx + 1}. ${s}`)
          .join("\n");
        groundedSourceBlock = `Scraped Verbatim Source Recipe (preserve EVERY ingredient measurement & step except substituting non-Halal items):\nTitle: ${parsed.recipe.title}\nTime: ${parsed.recipe.cookingTime} min | Servings: ${parsed.recipe.servings}\nIngredients:\n- ${ingLines}\nInstructions:\n${stepLines}`;
        groundedMethod = true;
      }
    } catch {
      // Fall through to grounded source extractors / Gemini hydration
    }
  }

  // Path 1B: Grounded text extraction for YouTube creator descriptions & Reddit threads
  if (!groundedSourceBlock && normalizedUrl) {
    try {
      const host = new URL(normalizedUrl).hostname.replace(/^www\./i, "").toLowerCase();
      if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtu.be") {
        const ytText = await extractYouTubeRecipeText(normalizedUrl, fetchImpl, 5_000);
        if (ytText) {
          groundedSourceBlock = `YouTube Video Description (${ytText.title || title}):\n${ytText.description}`;
          groundedMethod = true;
        }
      } else if (host === "reddit.com" || host.endsWith(".reddit.com")) {
        const redditText = await extractRedditRecipeText(normalizedUrl, fetchImpl, 4_000);
        if (redditText) {
          groundedSourceBlock = redditText.text;
          groundedMethod = true;
        }
      }
    } catch {
      // Ignore malformed URL or fetch error and fall through cleanly
    }
  }

  // Path 2: Complete recipe extraction / hydration via gemini-4-hydrogen (LOW)
  if (!apiKey) {
    return {
      ok: false,
      status: 500,
      error: "GEMINI_API_KEY environment variable is missing. Please configure it in your Secrets panel.",
    };
  }

  const cuisine = typeof options.cuisine === "string" ? options.cuisine.trim() : "";
  const mealType = typeof options.mealType === "string" ? options.mealType.trim() : "";
  const styleVariant = typeof options.styleVariant === "string" ? options.styleVariant.trim() : "";
  const keyTechnique = typeof options.keyTechnique === "string" ? options.keyTechnique.trim() : "";

  const sourceSection = groundedSourceBlock
    ? `\n<SOURCE_TEXT>\n${groundedSourceBlock}\n</SOURCE_TEXT>\n\nEXTRACTION RULE: Extract EVERY SINGLE ingredient (with exact measurements & units) and ALL steps directly from <SOURCE_TEXT> above without cutting off, summarizing, or dropping any pantry staples.\n`
    : "\n";

  const prompt = `Provide complete, authentic recipe details for "${title}"${source ? ` (${source})` : ""}.
${styleVariant ? `Style: ${styleVariant}. ` : ""}${cuisine ? `Cuisine: ${cuisine}. ` : ""}${mealType ? `Meal type: ${mealType}. ` : ""}${options.cookingTime ? `Target cook time: ~${options.cookingTime} min. ` : ""}${options.servings ? `Servings: ${options.servings}.` : ""}
${description ? `Summary: ${description}` : ""}
${keyTechnique ? `Key technique: ${keyTechnique}` : ""}${sourceSection}
RULES:
- NEVER truncate or omit ingredients or steps. Include EVERY SINGLE ingredient with exact measurements ({ name, amount (number >= 0), unit }) — including pantry staples such as eggs, egg yolks, granulated sugar, brown sugar, baking soda, baking powder, salt, vanilla, butter, oils, water, spices, and garnishes.
- SOURCE MEASUREMENT INTEGRITY: If <SOURCE_TEXT> lists dual measurements (e.g. "3/4 cup (168g) unsalted butter" or "220g (1 3/4 cups) flour"), keep the primary measurement in amount/unit and preserve the exact source alternate measurement in parentheses in name (e.g. "unsalted butter (168g)"). NEVER invent, round, or recalculate source numbers.
- Write ALL complete, actionable \`instructions\` steps in order (do NOT artificially cap step count).
- CONSISTENCY RULE: EVERY ingredient referenced anywhere in \`instructions\` MUST appear in \`ingredients\`.
- 100% HALAL MANDATORY: NO PORK or pork derivatives (bacon, ham, lard, pancetta, gelatin) and NO ALCOHOL except wine vinegars/mirin; adapt seamlessly using Halal substitutes.
- NO Jamie Oliver. Match the technique and style described above.
- Include concise \`notes\` (tips or substitute notes) and estimated per-serving \`nutrition\`.`;

  try {
    const normalizeRawIngredients = (arr: any): Ingredient[] =>
      Array.isArray(arr)
        ? arr
            .filter((i: any) => i && typeof i.name === "string" && i.name.trim())
            .map((i: any) => ({
              name: i.name.trim(),
              amount:
                typeof i.amount === "number" && Number.isFinite(i.amount) && i.amount >= 0
                  ? i.amount
                  : parseFloat(String(i.amount || "0")) || 0,
              unit: typeof i.unit === "string" ? i.unit.trim() : "",
            }))
        : [];

    const normalizeRawInstructions = (arr: any): string[] =>
      Array.isArray(arr)
        ? arr.map((s: any) => (typeof s === "string" ? s.trim() : "")).filter(Boolean)
        : [];

    const geminiPromise = callGeminiJsonDetailed<Record<string, any>>({
      apiKey,
      prompt,
      responseSchema: RECIPE_DETAILS_SCHEMA,
      temperature: 0.2,
      perModelTimeoutMs: 12_000,
      preferredModel: options.geminiModel,
      models: buildGeminiModelChain(options.geminiModel),
      enableGoogleSearch: false,
      deadlineAt: Date.now() + 18_000,
      parseAndValidate: (text) => {
        const obj = extractJsonObject(text);
        const ings = normalizeRawIngredients(obj?.ingredients);
        const steps = normalizeRawInstructions(obj?.instructions);
        if (ings.length > 0 && steps.length > 0) {
          return obj;
        }
        return null;
      },
      getValidationFeedback: (obj) => {
        const ings = normalizeRawIngredients(obj?.ingredients);
        const steps = normalizeRawInstructions(obj?.instructions);
        const completeness = validateRecipeCompleteness({
          ingredients: ings,
          instructions: steps,
        });
        if (!completeness.ok) {
          return completeness.missingIngredients.length > 0
            ? completeness.missingIngredients.join(", ")
            : completeness.reason || "Recipe omitted required ingredients or steps";
        }
        return null;
      },
      fetchImpl,
    });

    const heroImagePromise: Promise<string> = extractedHeroImage
      ? Promise.resolve(extractedHeroImage)
      : serperKey || braveKey
      ? findSourceHeroImage({
          title,
          source,
          sourceUrl: normalizedUrl,
          cuisine,
          serperKey,
          braveKey,
          fetchImpl,
          timeoutMs: 2_200,
        })
      : Promise.resolve("");

    const [geminiSettled, heroImgSettled] = await Promise.allSettled([
      geminiPromise,
      heroImagePromise,
    ]);

    if (geminiSettled.status === "rejected") {
      throw geminiSettled.reason;
    }

    const response = geminiSettled.value;
    const rawResolvedHeroImage =
      heroImgSettled.status === "fulfilled" ? heroImgSettled.value : "";
    const resolvedHeroImage = isCleanExtractedImageUrl(rawResolvedHeroImage)
      ? rawResolvedHeroImage
      : extractedHeroImage;

    const raw = response.parsed ?? extractJsonObject(response.text);
    const ingredients = normalizeRawIngredients(raw.ingredients);
    const instructions = normalizeRawInstructions(raw.instructions);

    if (ingredients.length === 0 || instructions.length === 0) {
      return {
        ok: false,
        status: 500,
        error: "Could not load full ingredients and steps for this recipe.",
      };
    }

    const cookingTime =
      typeof raw.cookingTime === "number" && Number.isFinite(raw.cookingTime) && raw.cookingTime > 0
        ? Math.round(raw.cookingTime)
        : options.cookingTime;
    const servings =
      typeof raw.servings === "number" && Number.isFinite(raw.servings) && raw.servings > 0
        ? Math.round(raw.servings)
        : options.servings;
    const cleanNotes = stripWebsiteSourceNotes(
      typeof raw.notes === "string" ? raw.notes : undefined,
      normalizedUrl
    );
    const nutrition =
      raw.nutrition && typeof raw.nutrition === "object"
        ? {
            calories: Math.max(0, Math.round(Number(raw.nutrition.calories) || 0)),
            protein: Math.max(0, Math.round(Number(raw.nutrition.protein) || 0)),
            carbs: Math.max(0, Math.round(Number(raw.nutrition.carbs) || 0)),
            fat: Math.max(0, Math.round(Number(raw.nutrition.fat) || 0)),
          }
        : undefined;

    const enrichedDetails = enrichIngredientsMeasurements(ingredients);

    return {
      ok: true,
      status: 200,
      data: {
        ingredients: enrichedDetails.ingredients,
        instructions,
        defaultUnitSystem: enrichedDetails.defaultUnitSystem,
        ...(cookingTime && cookingTime > 0 ? { cookingTime } : {}),
        ...(servings && servings > 0 ? { servings } : {}),
        ...(cleanNotes ? { notes: cleanNotes } : {}),
        ...(nutrition ? { nutrition } : {}),
        ...(resolvedHeroImage ? { imageUrl: resolvedHeroImage } : {}),
        detailSource: groundedMethod ? "page-extracted" : "gemini-curated",
      },
    };
  } catch (error: any) {
    console.error("Fetch Recipe Details Error:", error);
    return {
      ok: false,
      status: 500,
      error: formatGeminiError(error),
    };
  }
}

export interface ConvertIngredientInput {
  index: number;
  name: string;
  amount: number;
  unit: string;
}

export interface ConvertIngredientOutput {
  index: number;
  gramAmount?: number;
  volumeAmount?: number;
  volumeUnit?: string;
}

export interface ConvertIngredientsOptions {
  ingredients: ConvertIngredientInput[];
  geminiApiKey?: string;
  geminiModel?: string;
  fetchImpl?: typeof fetch;
}

const INGREDIENT_CONVERSION_SCHEMA = {
  type: "OBJECT",
  properties: {
    conversions: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          index: { type: "INTEGER" },
          gramAmount: { type: "NUMBER" },
          volumeAmount: { type: "NUMBER" },
          volumeUnit: { type: "STRING" },
        },
        required: ["index"],
      },
    },
  },
  required: ["conversions"],
};

export async function convertIngredientsWithGemini(
  options: ConvertIngredientsOptions
): Promise<ApiActionResult<{ conversions: ConvertIngredientOutput[] }>> {
  const validItems = Array.isArray(options.ingredients)
    ? options.ingredients
        .filter(
          (i): i is ConvertIngredientInput =>
            Boolean(i) &&
            typeof i.index === "number" &&
            Number.isInteger(i.index) &&
            i.index >= 0 &&
            typeof i.name === "string" &&
            i.name.trim().length > 0 &&
            typeof i.amount === "number" &&
            Number.isFinite(i.amount) &&
            i.amount > 0 &&
            typeof i.unit === "string" &&
            i.unit.trim().length > 0
        )
        .slice(0, 40)
    : [];

  if (validItems.length === 0) {
    return { ok: true, status: 200, data: { conversions: [] } };
  }

  const apiKey = options.geminiApiKey?.trim();
  if (!apiKey) {
    return { ok: true, status: 200, data: { conversions: [] } };
  }

  const lines = validItems
    .map((item) => `[${item.index}] ${item.amount} ${item.unit} ${item.name}`)
    .join("\n");

  const prompt = `You are a culinary food scientist and professional baker. Convert each recipe ingredient below using accurate real-world ingredient density (USDA / King Arthur Baking standards):

Ingredients:
${lines}

RULES:
- For every ingredient in volume units (cup, tbsp, tsp, fl oz, ml, l), return accurate \`gramAmount\` (number > 0).
- For every ingredient in metric weight units (g, kg), return accurate \`volumeAmount\` (number > 0) and \`volumeUnit\` (one of "tsp", "tbsp", "cup", "cups", or "oz"/"lb" for solid cuts of meat/fish/noodles), plus \`gramAmount\`.
- Return ONLY the matching \`index\` values provided above.`;

  try {
    const response = await callGeminiJsonDetailed<{ conversions: ConvertIngredientOutput[] }>({
      apiKey,
      prompt,
      responseSchema: INGREDIENT_CONVERSION_SCHEMA,
      temperature: 0.1,
      perModelTimeoutMs: 7_000,
      deadlineAt: Date.now() + 8_000,
      preferredModel: options.geminiModel,
      models: buildGeminiModelChain(options.geminiModel),
      enableGoogleSearch: false,
      parseAndValidate: (text) => {
        const obj = extractJsonObject(text);
        if (!obj || !Array.isArray(obj.conversions)) return null;
        return { conversions: obj.conversions };
      },
      fetchImpl: resolveFetch(options.fetchImpl),
    });

    const allowedIndices = new Set(validItems.map((item) => item.index));
    const rawList = response.parsed?.conversions ?? [];
    const conversions: ConvertIngredientOutput[] = [];

    for (const item of rawList) {
      if (!item || typeof item.index !== "number" || !allowedIndices.has(item.index)) {
        continue;
      }
      const entry: ConvertIngredientOutput = { index: item.index };
      if (typeof item.gramAmount === "number" && Number.isFinite(item.gramAmount) && item.gramAmount > 0) {
        entry.gramAmount = roundGramAmount(item.gramAmount);
      }
      if (
        typeof item.volumeAmount === "number" &&
        Number.isFinite(item.volumeAmount) &&
        item.volumeAmount > 0 &&
        typeof item.volumeUnit === "string" &&
        item.volumeUnit.trim()
      ) {
        entry.volumeAmount = parseFloat(item.volumeAmount.toFixed(2));
        entry.volumeUnit = item.volumeUnit.trim();
      }
      if (entry.gramAmount !== undefined || entry.volumeAmount !== undefined) {
        conversions.push(entry);
      }
    }

    return { ok: true, status: 200, data: { conversions } };
  } catch (error: any) {
    console.warn("Convert Ingredients Gemini fallback:", error?.message || error);
    return { ok: true, status: 200, data: { conversions: [] } };
  }
}

