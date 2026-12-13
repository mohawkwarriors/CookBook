import { searchEditorialFoodImages } from "./src/lib/editorialImageSearch";
import { parseRecipeFromUrl } from "./src/lib/recipeUrlParser";
import {
  convertIngredientsWithGemini,
  fetchRecipeDetails,
  generateRecipeFromPreferences,
  searchTopRecipes,
} from "./src/lib/geminiRecipes";

interface WorkerEnv {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  SERPER_API_KEY?: string;
  BRAVE_SEARCH_API_KEY?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
}

interface WorkerExecutionContext {
  waitUntil?(promise: Promise<unknown>): void;
}

function buildServerTimingHeader(timings?: {
  web?: number;
  gemini?: number;
  urlResolve?: number;
  tier3?: number;
  total: number;
}): string {
  if (!timings) return "";
  const parts: string[] = [];
  if (typeof timings.web === "number") parts.push(`web;dur=${timings.web}`);
  if (typeof timings.gemini === "number") parts.push(`gemini;dur=${timings.gemini}`);
  if (typeof timings.urlResolve === "number") parts.push(`urlResolve;dur=${timings.urlResolve}`);
  if (typeof timings.tier3 === "number") parts.push(`tier3;dur=${timings.tier3}`);
  parts.push(`total;dur=${timings.total}`);
  return parts.join(", ");
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx?: WorkerExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    const normalizedPath = url.pathname.replace(/\/+$/, "");

    if (normalizedPath === "/api/parse-url") {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            Allow: "POST, OPTIONS",
            "Cache-Control": "no-store",
          },
        });
      }

      if (request.method !== "POST") {
        return Response.json(
          { error: "Method not allowed. Use POST." },
          {
            status: 405,
            headers: {
              Allow: "POST, OPTIONS",
              "Cache-Control": "no-store",
            },
          }
        );
      }

      let rawUrl = "";
      try {
        const body = (await request.json()) as { url?: unknown } | null;
        if (body && typeof body.url === "string") {
          rawUrl = body.url;
        }
      } catch {
        return Response.json(
          { error: "Invalid JSON request body." },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }

      try {
        const result = await parseRecipeFromUrl({
          url: rawUrl,
          geminiApiKey: env.GEMINI_API_KEY,
          geminiModel: env.GEMINI_MODEL,
        });

        if (!result.ok) {
          return Response.json(
            { error: result.error },
            { status: result.status, headers: { "Cache-Control": "no-store" } }
          );
        }

        return Response.json(result.recipe, {
          status: 200,
          headers: { "Cache-Control": "no-store" },
        });
      } catch (err: any) {
        return Response.json(
          { error: err?.message || "An error occurred while parsing the URL." },
          { status: 500, headers: { "Cache-Control": "no-store" } }
        );
      }
    }

    if (normalizedPath === "/api/generate-recipe") {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: { Allow: "POST, OPTIONS", "Cache-Control": "no-store" },
        });
      }
      if (request.method !== "POST") {
        return Response.json(
          { error: "Method not allowed. Use POST." },
          { status: 405, headers: { Allow: "POST, OPTIONS", "Cache-Control": "no-store" } }
        );
      }

      let body: { preferences?: unknown } | null = null;
      try {
        body = (await request.json()) as { preferences?: unknown } | null;
      } catch {
        return Response.json(
          { error: "Invalid JSON request body." },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }

      const result = await generateRecipeFromPreferences({
        preferences: body?.preferences,
        geminiApiKey: env.GEMINI_API_KEY,
        geminiModel: env.GEMINI_MODEL,
      });

      return Response.json(result.ok ? result.data : { error: result.error }, {
        status: result.status,
        headers: { "Cache-Control": "no-store" },
      });
    }

    if (normalizedPath === "/api/search-top-recipes") {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: { Allow: "POST, OPTIONS", "Cache-Control": "no-store" },
        });
      }
      if (request.method !== "POST") {
        return Response.json(
          { error: "Method not allowed. Use POST." },
          { status: 405, headers: { Allow: "POST, OPTIONS", "Cache-Control": "no-store" } }
        );
      }

      let body: {
        query?: unknown;
        offset?: unknown;
        mode?: unknown;
        excludeTitles?: unknown;
        excludeUrls?: unknown;
      } | null = null;
      try {
        body = (await request.json()) as {
          query?: unknown;
          offset?: unknown;
          mode?: unknown;
          excludeTitles?: unknown;
          excludeUrls?: unknown;
        } | null;
      } catch {
        return Response.json(
          { error: "Invalid JSON request body." },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }

      const cleanQuery = typeof body?.query === "string" ? body.query.trim() : "";
      const offset = typeof body?.offset === "number" ? body.offset : 0;
      const rawMode = body?.mode;
      const mode =
        rawMode === "authentic" || rawMode === "quick" || rawMode === "community"
          ? rawMode
          : "all";
      const excludeTitles = Array.isArray(body?.excludeTitles)
        ? body.excludeTitles
            .filter((item): item is string => typeof item === "string")
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 30)
        : undefined;
      const excludeUrls = Array.isArray(body?.excludeUrls)
        ? body.excludeUrls
            .filter((item): item is string => typeof item === "string")
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 30)
        : undefined;

      const isCacheableInitialSearch =
        cleanQuery.length > 0 &&
        offset === 0 &&
        (!excludeTitles || excludeTitles.length === 0) &&
        (!excludeUrls || excludeUrls.length === 0);

      let edgeCache: any;
      let edgeCacheKey: Request | null = null;
      if (isCacheableInitialSearch) {
        try {
          edgeCache = typeof caches !== "undefined" ? (caches as any).default : undefined;
          if (edgeCache) {
            const normalizedQuery = cleanQuery.toLowerCase().replace(/\s+/g, " ").trim();
            edgeCacheKey = new Request(
              `https://cache.cookbook.internal/api/search-top-recipes?v=2&mode=${encodeURIComponent(
                mode
              )}&q=${encodeURIComponent(normalizedQuery)}`,
              { method: "GET" }
            );
            const cachedHit: Response | undefined = await edgeCache.match(edgeCacheKey);
            if (cachedHit) {
              const hitHeaders = new Headers(cachedHit.headers);
              hitHeaders.set("X-Search-Cache", "HIT");
              return new Response(cachedHit.body, {
                status: cachedHit.status,
                headers: hitHeaders,
              });
            }
          }
        } catch {
          // Non-fatal: proceed directly to live search if Edge Cache is unavailable
        }
      }

      const result = await searchTopRecipes({
        query: cleanQuery,
        offset,
        mode,
        excludeTitles,
        excludeUrls,
        geminiApiKey: env.GEMINI_API_KEY,
        geminiModel: env.GEMINI_MODEL,
        serperApiKey: env.SERPER_API_KEY,
        braveApiKey: env.BRAVE_SEARCH_API_KEY,
      });

      const serverTiming = result.ok
        ? buildServerTimingHeader(result.data?.searchMeta?.timingsMs)
        : "";
      const responseHeaders: Record<string, string> = {
        "Cache-Control": "no-store",
        "X-Search-Cache": "MISS",
        ...(serverTiming ? { "Server-Timing": serverTiming } : {}),
      };

      const jsonResponse = Response.json(result.ok ? result.data : { error: result.error }, {
        status: result.status,
        headers: responseHeaders,
      });

      if (
        isCacheableInitialSearch &&
        edgeCache &&
        edgeCacheKey &&
        result.ok &&
        result.data &&
        Array.isArray(result.data.recipes) &&
        result.data.recipes.length > 0
      ) {
        try {
          const cacheableResponse = Response.json(result.data, {
            status: 200,
            headers: {
              "Cache-Control": "public, max-age=1800",
              ...(serverTiming ? { "Server-Timing": serverTiming } : {}),
            },
          });
          const putPromise = edgeCache.put(edgeCacheKey, cacheableResponse);
          if (ctx?.waitUntil) {
            ctx.waitUntil(putPromise);
          } else {
            await putPromise;
          }
        } catch {
          // Ignore edge cache write failures cleanly
        }
      }

      return jsonResponse;
    }

    if (normalizedPath === "/api/fetch-recipe-details") {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: { Allow: "POST, OPTIONS", "Cache-Control": "no-store" },
        });
      }
      if (request.method !== "POST") {
        return Response.json(
          { error: "Method not allowed. Use POST." },
          { status: 405, headers: { Allow: "POST, OPTIONS", "Cache-Control": "no-store" } }
        );
      }

      let body: Record<string, unknown> | null = null;
      try {
        body = (await request.json()) as Record<string, unknown> | null;
      } catch {
        return Response.json(
          { error: "Invalid JSON request body." },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }

      const result = await fetchRecipeDetails({
        title: typeof body?.title === "string" ? body.title : "",
        source: typeof body?.source === "string" ? body.source : undefined,
        sourceUrl: typeof body?.sourceUrl === "string" ? body.sourceUrl : undefined,
        description: typeof body?.description === "string" ? body.description : undefined,
        cuisine: typeof body?.cuisine === "string" ? body.cuisine : undefined,
        mealType: typeof body?.mealType === "string" ? body.mealType : undefined,
        cookingTime: typeof body?.cookingTime === "number" ? body.cookingTime : undefined,
        servings: typeof body?.servings === "number" ? body.servings : undefined,
        keyTechnique: typeof body?.keyTechnique === "string" ? body.keyTechnique : undefined,
        styleVariant: typeof body?.styleVariant === "string" ? body.styleVariant : undefined,
        geminiApiKey: env.GEMINI_API_KEY,
        geminiModel: env.GEMINI_MODEL,
        serperApiKey: env.SERPER_API_KEY,
        braveApiKey: env.BRAVE_SEARCH_API_KEY,
      });

      return Response.json(result.ok ? result.data : { error: result.error }, {
        status: result.status,
        headers: { "Cache-Control": "no-store" },
      });
    }

    if (normalizedPath === "/api/convert-ingredients") {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: { Allow: "POST, OPTIONS", "Cache-Control": "no-store" },
        });
      }
      if (request.method !== "POST") {
        return Response.json(
          { error: "Method not allowed. Use POST." },
          { status: 405, headers: { Allow: "POST, OPTIONS", "Cache-Control": "no-store" } }
        );
      }

      let body: { ingredients?: unknown } | null = null;
      try {
        body = (await request.json()) as { ingredients?: unknown } | null;
      } catch {
        return Response.json(
          { error: "Invalid JSON request body." },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }

      const result = await convertIngredientsWithGemini({
        ingredients: Array.isArray(body?.ingredients) ? body.ingredients : [],
        geminiApiKey: env.GEMINI_API_KEY,
        geminiModel: env.GEMINI_MODEL,
      });

      return Response.json(result.ok ? result.data : { error: result.error }, {
        status: result.status,
        headers: { "Cache-Control": "no-store" },
      });
    }

    if (normalizedPath === "/api/search-recipe-images") {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204 });
      }

      const q = url.searchParams.get("q") || "";
      const cuisine = url.searchParams.get("cuisine") || "";
      const fresh = url.searchParams.get("fresh") === "1";

      const result = await searchEditorialFoodImages({
        query: q,
        cuisine,
        serperKey: env.SERPER_API_KEY,
        braveKey: env.BRAVE_SEARCH_API_KEY,
        maxResults: 10,
      });

      const cacheControl =
        !fresh && result.photos.length > 0 ? "public, max-age=3600" : "no-store";

      return Response.json(result, {
        headers: {
          "Cache-Control": cacheControl,
        },
      });
    }

    return env.ASSETS.fetch(request);
  },
};
