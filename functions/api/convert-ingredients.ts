import { convertIngredientsWithGemini } from "../../src/lib/geminiRecipes";

interface Env {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
}

interface PagesContext {
  request: Request;
  env: Env;
}

export const onRequest = async (context: PagesContext): Promise<Response> => {
  const { request, env } = context;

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
};
