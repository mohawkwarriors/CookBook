import { searchEditorialFoodImages } from "./src/lib/editorialImageSearch";
import { parseRecipeFromUrl } from "./src/lib/recipeUrlParser";
import { generateRecipeFromPreferences, searchTopRecipes } from "./src/lib/geminiRecipes";

interface WorkerEnv {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  SERPER_API_KEY?: string;
  BRAVE_SEARCH_API_KEY?: string;
  GEMINI_API_KEY?: string;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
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

      const result = await searchTopRecipes({
        query: typeof body?.query === "string" ? body.query : "",
        offset: typeof body?.offset === "number" ? body.offset : 0,
        mode,
        excludeTitles,
        excludeUrls,
        geminiApiKey: env.GEMINI_API_KEY,
        serperApiKey: env.SERPER_API_KEY,
        braveApiKey: env.BRAVE_SEARCH_API_KEY,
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
