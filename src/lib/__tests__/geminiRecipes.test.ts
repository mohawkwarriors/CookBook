import { describe, expect, it, vi } from "vitest";
import { resetDiscoveredGeminiModelsCache } from "../geminiModels";
import {
  extractGeminiCandidateText,
  fetchRecipeDetails,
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

  it("skips paywalled candidates (NYT Cooking) while verifying open culinary URLs from Stage 1 pool", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("google.serper.dev/search")) {
        return new Response(
          JSON.stringify({
            organic: [
              { title: "Carne Asada - NYT Cooking", link: "https://cooking.nytimes.com/recipes/1234-carne-asada" },
              {
                title: "Classic Carne Asada - Sally's Baking Addiction",
                link: "https://sallysbakingaddiction.com/classic-carne-asada/",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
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
                          ...makeRecipePayload("NYT Carne Asada")[0],
                          source: "NYT Cooking",
                          sourceUrl: "https://cooking.nytimes.com/recipes/1234-carne-asada",
                        },
                        {
                          ...makeRecipePayload("Classic Carne Asada")[0],
                          id: "2",
                          source: "Sally's Baking Addiction",
                          sourceUrl: "",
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
      return new Response("Not found", { status: 404 });
    });

    const result = await searchTopRecipes({
      query: "carne asada",
      geminiApiKey: "test-key",
      serperApiKey: "serper-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes.some((r) => r.source.includes("NYT"))).toBe(false);
    expect(result.data?.recipes[0].title).toBe("Classic Carne Asada");
    expect(result.data?.recipes[0].sourceUrl).toBe(
      "https://sallysbakingaddiction.com/classic-carne-asada/"
    );
    expect(result.data?.recipes[0].originType).toBe("verified-web");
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

  it("executes Tier 1 Hybrid RAG (Web + Reddit + YouTube + compact evidence + Gemini curation without blocking HTML fetches)", async () => {
    const serperCalls: string[] = [];
    const fetchedHtmlUrls: string[] = [];
    let capturedPrompt = "";

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("google.serper.dev/search")) {
        const body = JSON.parse(String(init?.body || "{}"));
        serperCalls.push(body.q);
        if (String(body.q).includes("site:reddit.com")) {
          return new Response(
            JSON.stringify({
              organic: [
                {
                  title: "What is the trick to authentic Irani chai? : r/IndianFood",
                  link: "https://www.reddit.com/r/IndianFood/comments/zczy8w/what_is_the_trick_to_irani_chai/",
                  snippet: "Real khoya or evaporated milk + separate dum tea decoction.",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (String(body.q).includes("site:youtube.com")) {
          return new Response(
            JSON.stringify({
              organic: [
                {
                  title: "Hyderabadi Irani Chai Recipe | Ranveer Brar - YouTube",
                  link: "https://www.youtube.com/watch?v=irani123",
                  snippet: "Cafe style dum chai with mawa.",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: "Irani Chai Recipe - Swasthi's Recipes",
                link: "https://www.indianhealthyrecipes.com/irani-chai/",
                snippet: "Authentic Hyderabadi Irani Tea.",
                rating: 4.9,
                ratingCount: 410,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.includes("indianhealthyrecipes.com/irani-chai")) {
        fetchedHtmlUrls.push(url);
        return new Response("Unexpected HTML scrape", { status: 500 });
      }

      if (url.includes("generativelanguage.googleapis.com")) {
        const body = JSON.parse(String(init?.body || "{}"));
        capturedPrompt = body?.contents?.[0]?.parts?.[0]?.text || "";
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        recipes: [
                          {
                            id: "1",
                            title: "Hyderabadi Dum Irani Chai",
                            source: "Swasthi's Recipes",
                            sourceRef: "SRC-1",
                            sourceUrl: "https://www.indianhealthyrecipes.com/irani-chai/",
                            description: "Rich slow-reduced milk and covered dum tea decoction.",
                            whyChosen: "Separates the tea decoction under dum from reduced milk for authentic café body.",
                            keyTechnique: "Sealed dum steeping of loose black tea with crushed cardamom.",
                            styleVariant: "Hyderabadi Dum",
                            cuisine: "Indian",
                            mealType: "Beverage",
                            cookingTime: 25,
                            servings: 2,
                            ingredients: [{ name: "Whole milk", amount: 1.5, unit: "cups" }],
                            instructions: ["Steep tea decoction covered and combine with reduced milk."],
                          },
                          {
                            id: "2",
                            title: "Mumbai Café Khoya Irani Chai",
                            source: "Curated Café Style",
                            sourceUrl: "https://hallucinated.example.com/fake-irani-chai",
                            description: "Velvety café-style tea enriched with mawa.",
                            cuisine: "Desi",
                            mealType: "Drink",
                            cookingTime: 20,
                            servings: 2,
                            ingredients: [{ name: "Khoya (mawa)", amount: 2, unit: "tbsp" }],
                            instructions: ["Simmer milk with khoya and pour over black tea decoction."],
                          },
                          {
                            id: "3",
                            title: "Chef Ranveer Brar Dum Irani Chai",
                            source: "Ranveer Brar",
                            sourceRef: "SRC-3",
                            sourceUrl: "https://www.youtube.com/watch?v=irani123",
                            description: "Spiced cream-top Irani chai using classic mawa reduction.",
                            cuisine: "Desi",
                            mealType: "Drink",
                            cookingTime: 30,
                            servings: 4,
                            ingredients: [{ name: "Loose Assam tea", amount: 3, unit: "tbsp" }],
                            instructions: ["Seal pot with foil and slow-brew decoction over gentle heat."],
                          },
                        ],
                        suggestedVariants: [
                          "Hyderabadi Dum Chai (Khoya)",
                          "Mumbai Irani Café Chai",
                          "Persian Saffron Chai",
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const result = await searchTopRecipes({
      query: "irani chai",
      mode: "authentic",
      geminiApiKey: "test-key",
      serperApiKey: "serper-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(fetchedHtmlUrls).toHaveLength(0);
    expect(serperCalls.some((q) => q.includes("site:reddit.com"))).toBe(true);
    expect(serperCalls.some((q) => q.includes("site:youtube.com"))).toBe(true);
    expect(capturedPrompt).toContain("<RETRIEVED_EVIDENCE>");
    expect(capturedPrompt).toContain("[SRC-1]");
    expect(capturedPrompt).toContain("r/IndianFood");

    expect(result.data?.recipes).toHaveLength(3);
    expect(result.data?.recipes[0].originType).toBe("verified-web");
    expect(result.data?.recipes[0].cuisine).toBe("Desi");
    expect(result.data?.recipes[0].mealType).toBe("Drink");
    expect(result.data?.recipes[0].styleVariant).toBe("Hyderabadi Dum");
    expect(result.data?.recipes[0].whyChosen).toContain("dum");
    expect(result.data?.recipes[0].rating).toBe(4.9);

    // Unverified hallucinated URL must not be kept or receive verified-web badge
    expect(result.data?.recipes[1].sourceUrl).not.toBe(
      "https://hallucinated.example.com/fake-irani-chai"
    );
    expect(result.data?.recipes[1].sourceUrl).not.toBe(
      result.data?.recipes[0].sourceUrl
    );
    expect(result.data?.recipes[1].originType).toBe("editorial-curated");
    expect(result.data?.recipes[2].originType).toBe("chef-video");

    expect(result.data?.suggestedVariants).toEqual([
      "Hyderabadi Dum Chai (Khoya)",
      "Mumbai Irani Café Chai",
      "Persian Saffron Chai",
    ]);
    expect(result.data?.searchMeta?.strategy).toBe("hybrid-web-rag");
    expect(result.data?.searchMeta?.communityInsightsUsed).toBe(true);
  });

  it("deduplicates excludeTitles on Show more pagination", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      recipes: [
                        ...makeRecipePayload("Hyderabadi Dum Irani Chai"),
                        { ...makeRecipePayload("Persian Saffron Chai")[0], id: "2" },
                      ],
                    }),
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
      query: "irani chai",
      offset: 5,
      excludeTitles: ["Hyderabadi Dum Irani Chai"],
      geminiApiKey: "test-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes).toHaveLength(1);
    expect(result.data?.recipes[0].title).toBe("Persian Saffron Chai");
  });

  it("uses Tier 2 Google Search grounding when no Serper/Brave key and strips tools on 400 rejection", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "google_search tool not supported with schema" } }), {
          status: 400,
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        recipes: [makeRecipePayload("Grounded Carne Asada")[0]],
                      }),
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
    expect(result.data?.recipes[0].title).toBe("Grounded Carne Asada");
    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(firstBody.tools).toEqual([{ google_search: {} }]);
    expect(secondBody.tools).toBeUndefined();
  });

  it("falls back to Tier 3 web extraction when Gemini returns empty recipes array and filters non-Halal via Brave", async () => {
    const porkHtml = `
      <html><head>
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Recipe",
        "name": "Pork Belly Tonkotsu Ramen",
        "recipeIngredient": ["1 lb pork belly", "2 tbsp mirin"],
        "recipeInstructions": [{"@type": "HowToStep", "text": "Braise pork belly."}]
      }
      </script>
      </head><body></body></html>
    `;

    const halalHtml = `
      <html><head>
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Recipe",
        "name": "Chicken Shoyu Ramen",
        "recipeCuisine": "Japanese",
        "recipeIngredient": ["1 lb chicken thighs", "2 tbsp mirin"],
        "recipeInstructions": [{"@type": "HowToStep", "text": "Simmer chicken broth and serve."}]
      }
      </script>
      </head><body></body></html>
    `;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("api.search.brave.com")) {
        return new Response(
          JSON.stringify({
            web: {
              results: [
                {
                  url: "https://example.com/pork-ramen",
                  title: "Pork Belly Ramen",
                  description: "Classic pork belly ramen.",
                },
                {
                  url: "https://www.justonecookbook.com/chicken-ramen/",
                  title: "Chicken Shoyu Ramen",
                  description: "Authentic chicken ramen.",
                },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("example.com/pork-ramen")) {
        return new Response(porkHtml, { status: 200, headers: { "Content-Type": "text/html" } });
      }
      if (url.includes("justonecookbook.com/chicken-ramen")) {
        return new Response(halalHtml, { status: 200, headers: { "Content-Type": "text/html" } });
      }
      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ recipes: [] }) }] } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("", { status: 404 });
    });

    const result = await searchTopRecipes({
      query: "ramen",
      geminiApiKey: "test-key",
      braveApiKey: "brave-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes).toHaveLength(1);
    expect(result.data?.recipes[0].title).toBe("Chicken Shoyu Ramen");
    expect(result.data?.recipes[0].source).toBe("Just One Cookbook");
    expect(result.data?.searchMeta?.strategy).toBe("web-extracted");
  });

  it("infers chef-video originType from Stage 1 pool and skips generic sources", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("google.serper.dev/search")) {
        const body = JSON.parse(String(init?.body || "{}"));
        const q = String(body.q || "");
        if (q.includes("site:youtube.com")) {
          return new Response(
            JSON.stringify({
              organic: [
                {
                  title: "Hyderabadi Irani Chai | Ranveer Brar",
                  link: "https://www.youtube.com/watch?v=ranveer99",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: "Irani Chai Discussion : r/IndianFood",
                link: "https://www.reddit.com/r/IndianFood/comments/abc/irani/",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        recipes: [
                          {
                            ...makeRecipePayload("Hyderabadi Irani Chai")[0],
                            source: "Ranveer Brar",
                            sourceUrl: "",
                          },
                          {
                            ...makeRecipePayload("Mumbai Café Irani Chai")[0],
                            id: "2",
                            source: "Curated Café Style",
                            sourceUrl: "https://hallucinated.example.com/nope",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("", { status: 404 });
    });

    const result = await searchTopRecipes({
      query: "irani chai",
      geminiApiKey: "test-key",
      serperApiKey: "serper-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes).toHaveLength(3);
    expect(result.data?.recipes[0].sourceUrl).toBe("https://www.youtube.com/watch?v=ranveer99");
    expect(result.data?.recipes[0].originType).toBe("chef-video");

    // Generic source with unverified URL must remain editorial-curated with empty sourceUrl
    expect(result.data?.recipes[1].sourceUrl).toBe("");
    expect(result.data?.recipes[1].originType).toBe("editorial-curated");

    // Unused Stage 1 Reddit result tops up under-filled batch cleanly
    expect(result.data?.recipes[2].sourceUrl).toBe(
      "https://www.reddit.com/r/IndianFood/comments/abc/irani/"
    );
    expect(result.data?.recipes[2].originType).toBe("community-consensus");
  });

  it("calls gemini-4-hydrogen on LOW first and fails over immediately on 503 without sleeping", async () => {
    const geminiModelsCalled: string[] = [];
    const requestBodies: any[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("generativelanguage.googleapis.com")) {
        const match = url.match(/models\/([^:]+):generateContent/);
        const modelId = match ? match[1] : "unknown";
        geminiModelsCalled.push(modelId);
        requestBodies.push(JSON.parse(String(init?.body || "{}")));

        if (geminiModelsCalled.length === 1) {
          return new Response(
            JSON.stringify({
              error: {
                code: 503,
                message: "This model is currently experiencing high demand.",
              },
            }),
            { status: 503, headers: { "Content-Type": "application/json" } }
          );
        }

        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        recipes: makeRecipePayload("Brown Butter Chocolate Chip Cookies"),
                        suggestedVariants: [],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const startedAt = Date.now();
    const result = await searchTopRecipes({
      query: "brown butter cookies",
      geminiApiKey: "test-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const elapsedMs = Date.now() - startedAt;

    expect(result.ok).toBe(true);
    expect(result.data?.recipes).toHaveLength(1);
    expect(geminiModelsCalled).toEqual(["gemini-4-hydrogen", "gemini-flash-latest"]);
    expect(requestBodies[0].generationConfig.thinkingConfig).toEqual({ thinkingLevel: "LOW" });
    expect(requestBodies[0].generationConfig.temperature).toBeUndefined();
    expect(elapsedMs).toBeLessThan(500);
  });

  it("preserves distinct recipes when Gemini reuses the same sourceRef within a batch", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("google.serper.dev/search")) {
        const body = JSON.parse(String(init?.body || "{}"));
        const q = String(body.q || "");
        if (q.includes("site:youtube.com")) {
          return new Response(
            JSON.stringify({
              organic: [
                {
                  title: "Brown Butter Cookies | Chef Demo",
                  link: "https://www.youtube.com/watch?v=bbcookies1",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: "Brown Butter Cookies - Sally's Baking Addiction",
                link: "https://sallysbakingaddiction.com/brown-butter-cookies/",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        recipes: [
                          {
                            ...makeRecipePayload("Chewy Brown Butter Cookies")[0],
                            id: "1",
                            source: "Sally's Baking Addiction",
                            sourceRef: "SRC-1",
                            sourceUrl: "https://sallysbakingaddiction.com/brown-butter-cookies/",
                          },
                          {
                            ...makeRecipePayload("Crispy Toffee Brown Butter Cookies")[0],
                            id: "2",
                            source: "Sally's Baking Addiction",
                            sourceRef: "SRC-1",
                            sourceUrl: "https://sallysbakingaddiction.com/brown-butter-cookies/",
                          },
                          {
                            ...makeRecipePayload("Espresso Brown Butter Cookies")[0],
                            id: "3",
                            source: "Chef Demo",
                            sourceRef: "SRC-2",
                            sourceUrl: "https://www.youtube.com/watch?v=bbcookies1",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const result = await searchTopRecipes({
      query: "brown butter cookies",
      geminiApiKey: "test-key",
      serperApiKey: "serper-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes).toHaveLength(3);
    expect(result.data?.recipes[0].sourceUrl).toBe(
      "https://sallysbakingaddiction.com/brown-butter-cookies/"
    );
    expect(result.data?.recipes[0].originType).toBe("verified-web");

    // Duplicate sourceRef/URL within the batch keeps the distinct recipe cleanly as editorial-curated
    expect(result.data?.recipes[1].title).toBe("Crispy Toffee Brown Butter Cookies");
    expect(result.data?.recipes[1].sourceUrl).toBe("");
    expect(result.data?.recipes[1].originType).toBe("editorial-curated");
  });

  it("tops up under-filled Gemini results with Tier 3 open blogs while skipping paywalled domains", async () => {
    const scrapedUrls: string[] = [];
    const buildRecipeHtml = (name: string) => `
      <html><head>
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Recipe",
        "name": "${name}",
        "totalTime": "PT25M",
        "recipeYield": "12 servings",
        "recipeIngredient": ["1 cup unsalted butter", "2 cups flour"],
        "recipeInstructions": ["Brown the butter and bake until golden."]
      }
      </script>
      </head><body></body></html>
    `;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("google.serper.dev/search")) {
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: "Brown Butter Cookies - NYT Cooking",
                link: "https://cooking.nytimes.com/recipes/101-brown-butter-cookies",
              },
              {
                title: "BA's Best Brown Butter Cookies - Bon Appetit",
                link: "https://www.bonappetit.com/recipe/brown-butter-cookies",
              },
              {
                title: "Brown Butter Cookies - Sally's Baking Addiction",
                link: "https://sallysbakingaddiction.com/brown-butter-cookies/",
              },
              {
                title: "Brown Butter Chocolate Chip Cookies - RecipeTin Eats",
                link: "https://www.recipetineats.com/brown-butter-cookies/",
              },
              {
                title: "Soft Brown Butter Cookies - Handle the Heat",
                link: "https://handletheheat.com/brown-butter-cookies/",
              },
              {
                title: "The Best Brown Butter Cookies - Broma Bakery",
                link: "https://bromabakery.com/brown-butter-cookies/",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        recipes: [
                          {
                            ...makeRecipePayload("Classic Salted Brown Butter Cookie")[0],
                            source: "Curated Kitchen",
                            sourceUrl: "",
                          },
                        ],
                        suggestedVariants: ["Salted Brown Butter"],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.startsWith("https://")) {
        scrapedUrls.push(url);
        if (url.includes("sallysbakingaddiction.com")) {
          return new Response(buildRecipeHtml("Sally's Brown Butter Cookies"), { status: 200 });
        }
        if (url.includes("recipetineats.com")) {
          return new Response(buildRecipeHtml("RecipeTin Brown Butter Cookies"), { status: 200 });
        }
        if (url.includes("handletheheat.com")) {
          return new Response(buildRecipeHtml("Handle the Heat Brown Butter Cookies"), { status: 200 });
        }
        if (url.includes("bromabakery.com")) {
          return new Response(buildRecipeHtml("Broma Bakery Brown Butter Cookies"), { status: 200 });
        }
      }

      return new Response("Not found", { status: 404 });
    });

    const result = await searchTopRecipes({
      query: "brown butter cookies",
      geminiApiKey: "test-key",
      serperApiKey: "serper-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes).toHaveLength(5);
    expect(scrapedUrls.some((u) => u.includes("cooking.nytimes.com"))).toBe(false);
    expect(scrapedUrls.some((u) => u.includes("bonappetit.com"))).toBe(false);
    expect(scrapedUrls).toHaveLength(4);
    expect(result.data?.recipes.map((r) => r.title)).toContain("Classic Salted Brown Butter Cookie");
    expect(result.data?.recipes.map((r) => r.title)).toContain("Sally's Brown Butter Cookies");
  });

  it("supports card-only Gemini search payload and populates searchMeta.timingsMs and modelUsed", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("google.serper.dev/search")) {
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: "Brown Butter Cookies - Sally's Baking Addiction",
                link: "https://sallysbakingaddiction.com/brown-butter-cookies/",
              },
              {
                title: "Brown Butter Chocolate Chip Cookies - RecipeTin Eats",
                link: "https://www.recipetineats.com/brown-butter-cookies/",
              },
              {
                title: "Soft Brown Butter Cookies - Handle the Heat",
                link: "https://handletheheat.com/brown-butter-cookies/",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        recipes: [
                          {
                            id: "1",
                            title: "Chewy Brown Butter Cookies",
                            source: "Sally's Baking Addiction",
                            sourceRef: "SRC-1",
                            sourceUrl: "https://sallysbakingaddiction.com/brown-butter-cookies/",
                            description: "Deeply nutty browned butter cookies with crisp edges.",
                            whyChosen: "Balanced dark brown sugar keeps the centers soft for days.",
                            keyTechnique: "Chill dough overnight to hydrate flour in melted brown butter.",
                            cuisine: "American",
                            mealType: "Dessert",
                            cookingTime: 35,
                            servings: 24,
                          },
                          {
                            id: "2",
                            title: "Bakery-Style Brown Butter Cookies",
                            source: "RecipeTin Eats",
                            sourceRef: "SRC-2",
                            sourceUrl: "https://www.recipetineats.com/brown-butter-cookies/",
                            description: "Thick cookies with pools of dark chocolate.",
                            cuisine: "American",
                            mealType: "Dessert",
                            cookingTime: 30,
                            servings: 16,
                          },
                          {
                            id: "3",
                            title: "Toffee Crunch Brown Butter Cookies",
                            source: "Handle the Heat",
                            sourceRef: "SRC-3",
                            sourceUrl: "https://handletheheat.com/brown-butter-cookies/",
                            description: "Caramelized toffee bits folded into toasted butter dough.",
                            cuisine: "American",
                            mealType: "Dessert",
                            cookingTime: 40,
                            servings: 18,
                          },
                          {
                            id: "4",
                            title: "Sea Salt Brown Butter Rye Cookies",
                            source: "Curated Kitchen",
                            description: "Earthy rye flour rounds out the sweet butterscotch notes.",
                            cuisine: "American",
                            mealType: "Dessert",
                            cookingTime: 30,
                            servings: 12,
                          },
                          {
                            id: "5",
                            title: "Espresso Brown Butter Sugar Cookies",
                            source: "Curated Kitchen",
                            description: "Crinkled brown butter sugar cookies dusted with espresso.",
                            cuisine: "American",
                            mealType: "Dessert",
                            cookingTime: 25,
                            servings: 20,
                          },
                        ],
                        suggestedVariants: ["Toffee Brown Butter Cookies", "Miso Brown Butter Cookies"],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const result = await searchTopRecipes({
      query: "brown butter cookies",
      geminiApiKey: "test-key",
      serperApiKey: "serper-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes).toHaveLength(5);
    expect(result.data?.recipes[0].ingredients).toEqual([]);
    expect(result.data?.recipes[0].instructions).toEqual([]);
    expect(result.data?.searchMeta?.modelUsed).toBe("gemini-4-hydrogen");
    expect(result.data?.searchMeta?.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.data?.searchMeta?.timingsMs?.total).toBeGreaterThanOrEqual(0);
    expect(result.data?.searchMeta?.timingsMs?.web).toBeGreaterThanOrEqual(0);
    expect(result.data?.searchMeta?.timingsMs?.gemini).toBeGreaterThanOrEqual(0);
  });

  it("strips google_search immediately on HTTP 429 and retries the same fast model ungrounded", async () => {
    const requestBodies: any[] = [];
    const modelsCalled: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("generativelanguage.googleapis.com")) {
        const match = url.match(/models\/([^:]+):generateContent/);
        const modelId = match ? match[1] : "unknown";
        modelsCalled.push(modelId);
        const body = JSON.parse(String(init?.body || "{}"));
        requestBodies.push(body);

        if (requestBodies.length === 1) {
          return new Response(
            JSON.stringify({
              error: {
                code: 429,
                status: "RESOURCE_EXHAUSTED",
                message: "Quota exceeded for Search Grounding requests per day (0 RPD on free tier).",
              },
            }),
            { status: 429, headers: { "Content-Type": "application/json" } }
          );
        }

        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        recipes: makeRecipePayload("Tahdig Crispy Saffron Rice"),
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const result = await searchTopRecipes({
      query: "tahdig",
      geminiApiKey: "test-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes).toHaveLength(1);
    expect(modelsCalled).toEqual(["gemini-4-hydrogen", "gemini-4-hydrogen"]);
    expect(requestBodies[0].tools).toEqual([{ google_search: {} }]);
    expect(requestBodies[1].tools).toBeUndefined();
    expect(result.data?.searchMeta?.strategy).toBe("gemini-curated");
  });

  it("performs zero post-Gemini Serper URL lookups even when some curated cards lack URLs", async () => {
    const serperQueries: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("google.serper.dev/search")) {
        const body = JSON.parse(String(init?.body || "{}"));
        serperQueries.push(String(body.q || ""));
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: "Brown Butter Cookies - Sally's Baking Addiction",
                link: "https://sallysbakingaddiction.com/brown-butter-cookies/",
              },
              {
                title: "Brown Butter Chocolate Chip Cookies - RecipeTin Eats",
                link: "https://www.recipetineats.com/brown-butter-cookies/",
              },
              {
                title: "Soft Brown Butter Cookies - Handle the Heat",
                link: "https://handletheheat.com/brown-butter-cookies/",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        recipes: [
                          {
                            ...makeRecipePayload("Card 1")[0],
                            source: "Sally's Baking Addiction",
                            sourceRef: "SRC-1",
                            sourceUrl: "https://sallysbakingaddiction.com/brown-butter-cookies/",
                          },
                          {
                            ...makeRecipePayload("Card 2")[0],
                            source: "RecipeTin Eats",
                            sourceRef: "SRC-2",
                            sourceUrl: "https://www.recipetineats.com/brown-butter-cookies/",
                          },
                          {
                            ...makeRecipePayload("Card 3")[0],
                            source: "Handle the Heat",
                            sourceRef: "SRC-3",
                            sourceUrl: "https://handletheheat.com/brown-butter-cookies/",
                          },
                          {
                            ...makeRecipePayload("Card 4")[0],
                            source: "Martha Stewart",
                            sourceUrl: "",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const result = await searchTopRecipes({
      query: "brown butter cookies",
      geminiApiKey: "test-key",
      serperApiKey: "serper-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes).toHaveLength(4);
    expect(serperQueries.some((q) => q.includes("Martha Stewart"))).toBe(false);
    expect((result.data?.searchMeta?.timingsMs as any)?.urlResolve).toBeUndefined();
  });

  it("auto-discovers live replacement Gemini models on 404 and respects geminiModel env override", async () => {
    resetDiscoveredGeminiModelsCache();
    const calledUrls: string[] = [];

    const discoveryFetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calledUrls.push(url);

      if (url.includes(":generateContent")) {
        if (url.includes("models/gemini-5-helium:generateContent")) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          recipes: makeRecipePayload("Future-Proofed Chai"),
                        }),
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
          JSON.stringify({ error: { code: 404, message: "Model is no longer supported." } }),
          { status: 404, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.includes("/v1beta/models")) {
        return new Response(
          JSON.stringify({
            models: [
              { name: "models/gemini-5-tts", supportedGenerationMethods: ["generateContent"] },
              { name: "models/gemini-4-carbon", supportedGenerationMethods: ["generateContent"] },
              { name: "models/gemini-5-helium", supportedGenerationMethods: ["generateContent"] },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const discoveredRes = await searchTopRecipes({
      query: "irani chai",
      geminiApiKey: "test-key",
      fetchImpl: discoveryFetchMock as unknown as typeof fetch,
    });

    expect(discoveredRes.ok).toBe(true);
    expect(discoveredRes.data?.recipes[0].title).toBe("Future-Proofed Chai");
    expect(discoveredRes.data?.searchMeta?.modelUsed).toBe("gemini-5-helium");
    expect(calledUrls.some((u) => u.includes("/v1beta/models?pageSize=100"))).toBe(true);

    // Override check
    const overrideModels: string[] = [];
    const overrideFetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const m = url.match(/models\/([^:]+):generateContent/);
      if (m) overrideModels.push(m[1]);
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ recipes: makeRecipePayload("Custom Model Chai") }) }],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const overrideRes = await searchTopRecipes({
      query: "irani chai",
      geminiApiKey: "test-key",
      geminiModel: "gemini-5-custom",
      fetchImpl: overrideFetchMock as unknown as typeof fetch,
    });

    expect(overrideRes.ok).toBe(true);
    expect(overrideModels[0]).toBe("gemini-5-custom");
  });

  it("strips ungrounded LLM ratings/reviewCounts and ungrounded URLs from search cards", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("google.serper.dev/search")) {
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: "Brown Butter Cookies - Sally's Baking Addiction",
                link: "https://sallysbakingaddiction.com/brown-butter-cookies/",
                snippet: "Soft cookies.",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.includes("generativelanguage.googleapis.com")) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        recipes: [
                          {
                            ...makeRecipePayload("Card With Hallucinated Rating")[0],
                            source: "Sally's Baking Addiction",
                            sourceRef: "SRC-1",
                            sourceUrl: "https://sallysbakingaddiction.com/brown-butter-cookies/",
                            rating: 4.9,
                            reviewCount: "9,999 reviews",
                          },
                          {
                            ...makeRecipePayload("Card With Invented URL")[0],
                            id: "2",
                            source: "Invented Blog",
                            sourceUrl: "https://invented-url.com/cookies",
                            rating: 5.0,
                            reviewCount: "1,234 reviews",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("Not found", { status: 404 });
    });

    const result = await searchTopRecipes({
      query: "brown butter cookies",
      geminiApiKey: "test-key",
      serperApiKey: "serper-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes).toHaveLength(2);
    expect(result.data?.recipes[0].rating).toBeUndefined();
    expect(result.data?.recipes[0].reviewCount).toBeUndefined();
    expect(result.data?.recipes[0].sourceUrl).toBe(
      "https://sallysbakingaddiction.com/brown-butter-cookies/"
    );
    expect(result.data?.recipes[1].sourceUrl).toBe("");
    expect(result.data?.recipes[1].rating).toBeUndefined();
    expect(result.data?.recipes[1].originType).toBe("editorial-curated");
  });

  it("uses zero-wait deterministic failover to verified non-paywalled search candidates when Gemini fails", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("google.serper.dev/search")) {
        return new Response(
          JSON.stringify({
            organic: [
              {
                title: "NYT Cookies - NYT Cooking",
                link: "https://cooking.nytimes.com/recipes/100-nyt-cookies",
              },
              {
                title: "Best Chocolate Chip Cookies - Broma Bakery",
                link: "https://bromabakery.com/best-chocolate-chip-cookies/",
                snippet: "Brown butter cookies.",
                rating: 4.9,
                ratingCount: 820,
              },
              {
                title: "Soft Chocolate Chip Cookies - Handle the Heat",
                link: "https://handletheheat.com/bakery-style-chocolate-chip-cookies/",
                snippet: "Thick and chewy cookies.",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      // Gemini fails on all models; open blogs return 503 during Tier 3 scrape window
      return new Response("Service unavailable", { status: 503 });
    });

    const result = await searchTopRecipes({
      query: "chocolate chip cookies",
      geminiApiKey: "test-key",
      serperApiKey: "serper-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.data?.recipes).toHaveLength(2);
    expect(result.data?.recipes.some((r) => r.sourceUrl?.includes("nytimes.com"))).toBe(false);
    expect(result.data?.recipes[0].source).toBe("Broma Bakery");
    expect(result.data?.recipes[0].rating).toBe(4.9);
    expect(result.data?.recipes[0].cookingTime).toBe(0);
    expect(result.data?.recipes[0].servings).toBe(0);
    expect(result.data?.recipes[0].ingredients).toEqual([]);
  });

  describe("fetchRecipeDetails", () => {
    it("extracts fast open blog JSON-LD and hero image directly without calling Gemini", async () => {
      let geminiCalled = false;
      const blogHtml = `
        <html><head>
        <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "Recipe",
          "name": "Brown Butter Chocolate Chip Cookies",
          "image": "https://sallysbakingaddiction.com/wp-content/uploads/bb-cookies.jpg",
          "totalTime": "PT35M",
          "recipeYield": "24 servings",
          "recipeIngredient": ["1 cup unsalted butter", "2.25 cups all-purpose flour"],
          "recipeInstructions": [
            {"@type": "HowToStep", "text": "Brown the butter in a light skillet."},
            {"@type": "HowToStep", "text": "Fold in chocolate chips and bake at 350F."}
          ]
        }
        </script>
        </head><body></body></html>
      `;

      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("generativelanguage.googleapis.com")) {
          geminiCalled = true;
          return new Response("Should not call Gemini", { status: 500 });
        }
        if (url.includes("sallysbakingaddiction.com")) {
          return new Response(blogHtml, { status: 200, headers: { "Content-Type": "text/html" } });
        }
        return new Response("Not found", { status: 404 });
      });

      const result = await fetchRecipeDetails({
        title: "Brown Butter Chocolate Chip Cookies",
        source: "Sally's Baking Addiction",
        sourceUrl: "https://sallysbakingaddiction.com/brown-butter-cookies/",
        geminiApiKey: "test-key",
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      expect(result.ok).toBe(true);
      expect(geminiCalled).toBe(false);
      expect(result.data?.detailSource).toBe("web-extracted");
      expect(result.data?.ingredients).toHaveLength(2);
      expect(result.data?.instructions).toHaveLength(2);
      expect(result.data?.imageUrl).toBe(
        "https://sallysbakingaddiction.com/wp-content/uploads/bb-cookies.jpg"
      );
    });

    it("rejects paywalled URLs, preserves Halal-adapted verbatim blog scrapes, and extracts YouTube recipe descriptions", async () => {
      const scrapedUrls: string[] = [];
      let geminiCalledForNonHalal = false;

      const nonHalalHtml = `
        <html><head>
        <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "Recipe",
          "name": "Bacon Carbonara",
          "image": "https://sallysbakingaddiction.com/wp-content/uploads/carbonara-hero.jpg",
          "totalTime": "PT25M",
          "recipeYield": "4 servings",
          "recipeIngredient": ["4 slices pork bacon", "0.5 cup dry white wine", "1 lb spaghetti"],
          "recipeInstructions": ["Crisp the bacon and deglaze with wine."]
        }
        </script>
        </head><body></body></html>
      `;

      const ytWatchHtml = `<html><head><title>Hyderabadi Irani Chai | Ranveer Brar - YouTube</title></head><body>{"videoDetails":{"shortDescription":"Ingredients:\\n2 cups whole milk\\n3 tbsp Assam black tea\\n4 green cardamom pods\\n2 tbsp khoya\\n\\nMethod:\\n1. Simmer milk with khoya for 10 minutes.\\n2. Steep tea decoction under dum and combine."}}</body></html>`;

      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("cooking.nytimes.com")) {
          scrapedUrls.push(url);
          return new Response("Forbidden", { status: 403 });
        }
        if (url.includes("sallysbakingaddiction.com/carbonara")) {
          scrapedUrls.push(url);
          return new Response(nonHalalHtml, { status: 200, headers: { "Content-Type": "text/html" } });
        }
        if (url.includes("youtube.com/watch?v=irani123456")) {
          return new Response(ytWatchHtml, { status: 200, headers: { "Content-Type": "text/html" } });
        }
        if (url.includes("generativelanguage.googleapis.com")) {
          geminiCalledForNonHalal = url.includes("carbonara");
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          cookingTime: 25,
                          servings: 2,
                          ingredients: [
                            { name: "Whole milk", amount: 2, unit: "cups" },
                            { name: "Assam black tea", amount: 3, unit: "tbsp" },
                            { name: "Green cardamom pods", amount: 4, unit: "" },
                            { name: "Khoya", amount: 2, unit: "tbsp" },
                          ],
                          instructions: [
                            "Simmer milk with khoya for 10 minutes.",
                            "Steep tea decoction under dum and combine.",
                          ],
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response("Not found", { status: 404 });
      });

      // 1. Paywalled NYT URL is rejected immediately with 422 and zero scraping
      const paywallRes = await fetchRecipeDetails({
        title: "NYT Brown Butter Chocolate Chip Cookies",
        source: "NYT Cooking",
        sourceUrl: "https://cooking.nytimes.com/recipes/123-brown-butter-cookies",
        geminiApiKey: "test-key",
        serperApiKey: "serper-key",
        fetchImpl: fetchMock as unknown as typeof fetch,
      });
      expect(paywallRes.ok).toBe(false);
      expect(paywallRes.status).toBe(422);
      expect(scrapedUrls).toHaveLength(0);

      // 2. Non-Halal blog scrape preserves verbatim recipe adapted via applyHalalGuardrail & original hero image
      const nonHalalRes = await fetchRecipeDetails({
        title: "Classic Carbonara",
        source: "Open Food Blog",
        sourceUrl: "https://sallysbakingaddiction.com/carbonara/",
        geminiApiKey: "test-key",
        fetchImpl: fetchMock as unknown as typeof fetch,
      });
      expect(nonHalalRes.ok).toBe(true);
      expect(nonHalalRes.data?.detailSource).toBe("web-extracted");
      expect(geminiCalledForNonHalal).toBe(false);
      expect(nonHalalRes.data?.ingredients[0].name).toContain("beef bacon");
      expect(nonHalalRes.data?.imageUrl).toBe(
        "https://sallysbakingaddiction.com/wp-content/uploads/carbonara-hero.jpg"
      );

      // 3. YouTube sourceUrl extracts video description and attaches i.ytimg.com thumbnail
      const ytRes = await fetchRecipeDetails({
        title: "Hyderabadi Irani Chai",
        source: "Ranveer Brar (YouTube)",
        sourceUrl: "https://www.youtube.com/watch?v=irani123456",
        geminiApiKey: "test-key",
        fetchImpl: fetchMock as unknown as typeof fetch,
      });
      expect(ytRes.ok).toBe(true);
      expect(ytRes.data?.detailSource).toBe("page-extracted");
      expect(ytRes.data?.ingredients).toHaveLength(4);
      expect(ytRes.data?.imageUrl).toBe(
        "https://i.ytimg.com/vi/irani123456/hqdefault.jpg"
      );
    });

    it("rejects abbreviated Broma Bakery 4-ingredient Gemini responses & MAX_TOKENS truncation and retries cleanly", async () => {
      const requestBodies: any[] = [];
      let callCount = 0;

      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("generativelanguage.googleapis.com")) {
          callCount += 1;
          requestBodies.push(JSON.parse(String(init?.body || "{}")));

          // Call 1 (gemini-4-hydrogen): simulates truncated MAX_TOKENS -> rejected without parsing
          if (callCount === 1) {
            return new Response(
              JSON.stringify({
                candidates: [
                  {
                    finishReason: "MAX_TOKENS",
                    content: {
                      parts: [
                        {
                          text: JSON.stringify({
                            ingredients: [
                              { name: "Unsalted Butter", amount: 170, unit: "g" },
                              { name: "All-purpose Flour", amount: 210, unit: "g" },
                            ],
                            instructions: ["Brown butter.", "Bake."],
                          }),
                        },
                      ],
                    },
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
          }

          // Call 2 (gemini-flash-latest): simulates incomplete 4-ingredient cookie output referencing missing ingredients
          if (callCount === 2) {
            return new Response(
              JSON.stringify({
                candidates: [
                  {
                    finishReason: "STOP",
                    content: {
                      parts: [
                        {
                          text: JSON.stringify({
                            cookingTime: 25,
                            servings: 12,
                            ingredients: [
                              { name: "Unsalted Butter", amount: 170, unit: "g" },
                              { name: "All-purpose Flour", amount: 210, unit: "g" },
                              { name: "Dark Brown Sugar", amount: 200, unit: "g" },
                              { name: "Semi-sweet Chocolate", amount: 200, unit: "g" },
                            ],
                            instructions: [
                              "Brown the unsalted butter in a skillet.",
                              "Whisk dark brown sugar and granulated sugar with the brown butter, then beat in egg, egg yolk, and vanilla extract.",
                              "Fold in all-purpose flour, baking soda, and salt, then fold in chopped chocolate.",
                              "Scoop and bake at 350F until edges are golden.",
                            ],
                          }),
                        },
                      ],
                    },
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
          }

          // Call 3 (corrective retry on gemini-flash-latest): returns all 9 ingredients
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  finishReason: "STOP",
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          cookingTime: 91,
                          servings: 15,
                          ingredients: [
                            { name: "Unsalted Butter", amount: 0.75, unit: "cup" },
                            { name: "Dark Brown Sugar", amount: 1, unit: "cup" },
                            { name: "Granulated Sugar", amount: 0.25, unit: "cup" },
                            { name: "Egg", amount: 1, unit: "large" },
                            { name: "Egg Yolk", amount: 1, unit: "large" },
                            { name: "Vanilla Extract", amount: 1, unit: "tbsp" },
                            { name: "All-purpose Flour", amount: 1.75, unit: "cups" },
                            { name: "Baking Soda", amount: 0.75, unit: "tsp" },
                            { name: "Salt", amount: 1, unit: "tsp" },
                            { name: "Semi-sweet Chocolate Chips", amount: 1, unit: "cup" },
                          ],
                          instructions: [
                            "Brown the unsalted butter in a skillet.",
                            "Whisk dark brown sugar and granulated sugar with the brown butter, then beat in egg, egg yolk, and vanilla extract.",
                            "Fold in all-purpose flour, baking soda, and salt, then fold in chocolate chips.",
                            "Scoop and bake at 350F until edges are golden.",
                          ],
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        return new Response("Server error", { status: 500 });
      });

      const res = await fetchRecipeDetails({
        title: "Best Chocolate Chip Cookies",
        source: "Broma Bakery",
        sourceUrl: "https://bromabakery.com/best-chocolate-chip-cookies/",
        geminiApiKey: "test-key",
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      expect(res.ok).toBe(true);
      expect(callCount).toBe(3);
      expect(requestBodies[0].generationConfig.maxOutputTokens).toBeUndefined();
      expect(requestBodies[0].generationConfig.thinkingConfig).toEqual({ thinkingLevel: "LOW" });
      expect(requestBodies[2].contents[0].parts[0].text).toContain("CORRECTION REQUIRED:");
      expect(res.data?.ingredients).toHaveLength(10);
      expect(res.data?.servings).toBe(15);
    });
  });
});
