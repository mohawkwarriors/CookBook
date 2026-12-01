import { describe, expect, it, vi } from "vitest";
import {
  extractGeminiCandidateText,
  formatGeminiError,
  searchTopRecipes,
} from "../geminiRecipes";

function makeRecipePayload(title = "Carne Asada") {
  return [
    {
      id: "1",
      title,
      source: "Serious Eats",
      rating: 4.9,
      reviewCount: "1,200 reviews",
      description: "Citrus-marinated grilled flank steak.",
      keyTechnique: "High-heat charcoal sear.",
      cuisine: "Mexican",
      mealType: "Main",
      cookingTime: 40,
      servings: 4,
      ingredients: [{ name: "Flank Steak", amount: 2, unit: "lbs" }],
      instructions: ["Marinate steak and grill over high heat."],
    },
  ];
}

describe("extractGeminiCandidateText", () => {
  it("skips thought parts and returns non-thought JSON text", () => {
    const text = extractGeminiCandidateText({
      candidates: [
        {
          content: {
            parts: [
              { thought: true, text: "Let me think about carne asada..." },
              { text: JSON.stringify(makeRecipePayload()) },
            ],
          },
        },
      ],
    });
    expect(JSON.parse(text)).toHaveLength(1);
    expect(JSON.parse(text)[0].title).toBe("Carne Asada");
  });
});

describe("formatGeminiError", () => {
  it("formats API key, 403 referrer, quota, timeout, 404, and fallback details clearly", () => {
    expect(formatGeminiError(new Error("400 API_KEY_INVALID"))).toContain("invalid or expired");
    expect(formatGeminiError(new Error("403 PERMISSION_DENIED referer blocked"))).toContain(
      "HTTP referrer restrictions"
    );
    expect(formatGeminiError(new Error("429 RESOURCE_EXHAUSTED"))).toContain("quota");
    expect(formatGeminiError(new Error("AbortError: The operation was aborted"))).toContain("timed out");
    expect(formatGeminiError(new Error("404 NOT_FOUND"))).toContain("404");
    expect(formatGeminiError(new Error("TypeError: Illegal invocation AIzaSySecretKey123"))).toContain(
      "Illegal invocation [redacted]"
    );
  });
});

describe("searchTopRecipes", () => {
  it("handles Gemini 3.x thinking parts, preserves unbound fetch this-context, and filters Jamie Oliver", async () => {
    const fetchMock = vi.fn(function (this: unknown) {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Illegal invocation");
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { thought: true, text: "Thinking..." },
                    {
                      text: JSON.stringify([
                        ...makeRecipePayload("Kenji's Carne Asada"),
                        {
                          ...makeRecipePayload("Jamie Oliver's Carne Asada"),
                          id: "2",
                          source: "Jamie Oliver",
                        },
                      ]),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );
    });

    const result = await searchTopRecipes({
      query: "carne asada",
      geminiApiKey: "test-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes).toHaveLength(1);
    expect(result.data?.recipes[0].title).toBe("Kenji's Carne Asada");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to next active model when first model returns 404", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("404 model not found", { status: 404 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(makeRecipePayload()) }] } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const result = await searchTopRecipes({
      query: "carne asada",
      geminiApiKey: "test-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes[0].title).toBe("Carne Asada");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries without thinkingConfig if rejected with 400", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "Unknown name \"thinkingConfig\"" } }), {
          status: 400,
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(makeRecipePayload()) }] } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    const result = await searchTopRecipes({
      query: "carne asada",
      geminiApiKey: "test-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(secondBody.generationConfig.thinkingConfig).toBeUndefined();
  });

  it("stops immediately on fatal 403 error and surfaces actionable message when no Serper key", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "API_KEY_SERVICE_BLOCKED" } }), {
        status: 403,
      })
    );

    const result = await searchTopRecipes({
      query: "carne asada",
      geminiApiKey: "bad-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(false);
    expect(result.error).toContain("403");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to Serper + Schema.org extraction when Gemini fails and SERPER_API_KEY is set", async () => {
    const htmlWithJsonLd = `
      <html><head>
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Recipe",
        "name": "Authentic Carne Asada",
        "description": "Juicy grilled steak.",
        "totalTime": "PT35M",
        "recipeYield": "4 servings",
        "recipeIngredient": ["2 lbs flank steak", "2 limes"],
        "recipeInstructions": [{"@type": "HowToStep", "text": "Grill steak."}]
      }
      </script>
      </head><body></body></html>
    `;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response("Quota exceeded", { status: 429 });
      }
      if (url.includes("google.serper.dev/search")) {
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: "Carne Asada - Serious Eats",
                link: "https://www.seriouseats.com/carne-asada-recipe",
                rating: 4.9,
                ratingCount: 340,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(htmlWithJsonLd, {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    });

    const result = await searchTopRecipes({
      query: "carne asada",
      geminiApiKey: "test-key",
      serperApiKey: "serper-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes).toHaveLength(1);
    expect(result.data?.recipes[0].title).toBe("Authentic Carne Asada");
    expect(result.data?.recipes[0].source).toBe("Serious Eats");
    expect(result.data?.recipes[0].rating).toBe(4.9);
  });

  it("verifies and prefers matching culinary domain sourceUrls via Serper for Gemini results", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify([
                        {
                          ...makeRecipePayload("Classic Carne Asada")[0],
                          source: "NYT Cooking",
                          sourceUrl: "https://cooking.nytimes.com",
                        },
                      ]),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          organic: [
            { title: "Random Blog", link: "https://example.com/carne-asada" },
            {
              title: "Classic Carne Asada Recipe - NYT Cooking",
              link: "https://cooking.nytimes.com/recipes/1234-classic-carne-asada",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const result = await searchTopRecipes({
      query: "carne asada",
      geminiApiKey: "test-key",
      serperApiKey: "serper-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes[0].sourceUrl).toBe(
      "https://cooking.nytimes.com/recipes/1234-classic-carne-asada"
    );
  });

  it("drops bare homepage sourceUrls from Gemini when Serper is unavailable", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify([
                      {
                        ...makeRecipePayload("Classic Carne Asada")[0],
                        sourceUrl: "https://www.seriouseats.com/",
                      },
                    ]),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const result = await searchTopRecipes({
      query: "carne asada",
      geminiApiKey: "test-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes[0].sourceUrl).toBe("");
  });
});
