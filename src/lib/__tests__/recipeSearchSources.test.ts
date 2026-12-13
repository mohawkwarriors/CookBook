import { describe, expect, it, vi } from "vitest";
import {
  buildWebSearchQueries,
  canonicalizeRecipeUrl,
  cleanBaseRecipeQuery,
  formatSourceFromUrl,
  isFastScrapeableRecipeUrl,
  isLikelyNonHalalRecipe,
  isScrapeableRecipeUrl,
  normalizeRecipeCuisine,
  normalizeRecipeMealType,
  scoreWebCandidate,
  searchWebResults,
} from "../recipeSearchSources";

describe("recipeSearchSources", () => {
  it("cleans trailing recipe keyword and builds mode-specific multi-angle queries", () => {
    expect(cleanBaseRecipeQuery("irani chai recipe")).toBe("irani chai");
    expect(cleanBaseRecipeQuery("  Hyderabadi   biryani recipes ")).toBe("Hyderabadi biryani");

    const allQueries = buildWebSearchQueries("irani chai recipe", "all", 0);
    expect(allQueries.map((q) => q.bucket)).toEqual(["web", "community", "video"]);
    expect(allQueries[0].q).toBe("irani chai recipe");
    expect(allQueries[1].q).toBe("site:reddit.com irani chai recipe");
    expect(allQueries[2].q).toBe("site:youtube.com irani chai recipe");

    const authQueries = buildWebSearchQueries("irani chai", "authentic", 0);
    expect(authQueries[0].q).toBe("irani chai traditional authentic recipe");

    const commQueries = buildWebSearchQueries("irani chai", "community", 0);
    expect(commQueries[0].bucket).toBe("community");

    const quickQueries = buildWebSearchQueries("irani chai", "quick", 0);
    expect(quickQueries.every((q) => q.bucket === "web")).toBe(true);

    const pagedQueries = buildWebSearchQueries("irani chai", "all", 5);
    expect(pagedQueries).toHaveLength(1);
    expect(pagedQueries[0].page).toBe(2);
  });

  it("ranks regional culinary authorities above SEO shortcut blogs and blocks Jamie Oliver", () => {
    const regional = scoreWebCandidate(
      {
        url: "https://www.indianhealthyrecipes.com/irani-chai/",
        title: "Irani Chai Recipe (Hyderabadi Dum Tea) - Swasthi's Recipes",
        snippet: "Authentic Hyderabadi Irani chai slow reduced milk with green cardamom.",
        bucket: "web",
        rating: 4.9,
        ratingCount: 320,
      },
      "authentic"
    );

    const persian = scoreWebCandidate(
      {
        url: "https://persianmama.com/persian-brewed-tea/",
        title: "Traditional Persian Brewed Tea",
        snippet: "Classic homemade Persian tea steeped slowly with cardamom.",
        bucket: "web",
      },
      "authentic"
    );

    const seoShortcut = scoreWebCandidate(
      {
        url: "https://randomseo.example.com/top-10-irani-chai-recipes/",
        title: "Top 10 Easy 5-Minute Irani Chai Shortcut Recipes",
        snippet: "Quick lazy hack roundup collection.",
        bucket: "web",
      },
      "authentic"
    );

    const jamie = scoreWebCandidate(
      {
        url: "https://www.jamieoliver.com/recipes/tea-recipes/chai/",
        title: "Jamie Oliver Chai",
        snippet: "Simple spiced tea.",
        bucket: "web",
      },
      "all"
    );

    expect(regional).toBeGreaterThan(seoShortcut);
    expect(persian).toBeGreaterThan(seoShortcut);
    expect(jamie).toBe(-1000);
  });

  it("detects non-Halal pork/alcohol while permitting safe lookalikes and vinegars", () => {
    expect(
      isLikelyNonHalalRecipe({
        title: "Crispy Pork Belly Ramen",
        ingredients: [{ name: "pork belly" }, { name: "mirin" }],
      })
    ).toBe(true);

    expect(
      isLikelyNonHalalRecipe({
        title: "Coq au Vin",
        ingredients: [{ name: "chicken thighs" }, { name: "dry red wine" }],
      })
    ).toBe(true);

    expect(
      isLikelyNonHalalRecipe({
        title: "Shaoxing Stir Fry",
        ingredients: [{ name: "shaoxing cooking wine" }],
      })
    ).toBe(true);

    expect(
      isLikelyNonHalalRecipe({
        title: "Halal Beef Bacon & Ginger Beer Glazed Kale",
        description: "Uses halal beef bacon, red wine vinegar, mirin, and graham cracker crust.",
        ingredients: [
          { name: "beef bacon" },
          { name: "turkey bacon" },
          { name: "ginger beer" },
          { name: "root beer" },
          { name: "red wine vinegar" },
          { name: "mirin" },
          { name: "bourbon vanilla extract" },
          { name: "fresh ginger" },
          { name: "turmeric" },
          { name: "kale" },
        ],
        instructions: ["Crisp the beef bacon and deglaze with red wine vinegar and ginger beer."],
      })
    ).toBe(false);
  });

  it("canonicalizes URLs, drops Vertex redirects and bare homepages, and formats sources", () => {
    expect(canonicalizeRecipeUrl("https://www.indianhealthyrecipes.com/irani-chai/?utm_source=x#top")).toBe(
      "https://indianhealthyrecipes.com/irani-chai"
    );
    expect(canonicalizeRecipeUrl("https://www.seriouseats.com/")).toBe("");
    expect(
      canonicalizeRecipeUrl(
        "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQE123"
      )
    ).toBe("");

    expect(formatSourceFromUrl("https://www.teaforturmeric.com/irani-chai/")).toBe(
      "Tea for Turmeric"
    );
    expect(
      formatSourceFromUrl("https://www.reddit.com/r/IndianFood/comments/abc/irani_chai/")
    ).toBe("Reddit · r/IndianFood");
    expect(
      formatSourceFromUrl(
        "https://www.youtube.com/watch?v=123",
        "Hyderabadi Irani Chai | Ranveer Brar - YouTube"
      )
    ).toBe("Ranveer Brar (YouTube)");

    expect(isScrapeableRecipeUrl("https://www.pinterest.com/pin/123")).toBe(false);
    expect(isScrapeableRecipeUrl("https://www.reddit.com/r/IndianFood/comments/1")).toBe(false);
    expect(isScrapeableRecipeUrl("https://www.indianhealthyrecipes.com/irani-chai/")).toBe(true);

    expect(normalizeRecipeCuisine("Hyderabadi")).toBe("Desi");
    expect(normalizeRecipeCuisine("Iranian")).toBe("Persian");
    expect(normalizeRecipeCuisine("Lebanese")).toBe("Middle Eastern");
    expect(normalizeRecipeMealType("Beverage", "Irani Chai")).toBe("Drink");
  });

  it("skips paywalled and bot-blocked domains in isFastScrapeableRecipeUrl while allowing open blogs", () => {
    expect(isFastScrapeableRecipeUrl("https://cooking.nytimes.com/recipes/123-brown-butter-cookies")).toBe(false);
    expect(isFastScrapeableRecipeUrl("https://www.bonappetit.com/recipe/brown-butter-cookies")).toBe(false);
    expect(isFastScrapeableRecipeUrl("https://www.seriouseats.com/the-food-lab-best-chocolate-chip-cookie-recipe")).toBe(false);
    expect(isFastScrapeableRecipeUrl("https://www.americastestkitchen.com/recipes/1234-cookies")).toBe(false);

    expect(isFastScrapeableRecipeUrl("https://sallysbakingaddiction.com/chewy-chocolate-chip-cookies/")).toBe(true);
    expect(isFastScrapeableRecipeUrl("https://www.indianhealthyrecipes.com/irani-chai/")).toBe(true);
    expect(isFastScrapeableRecipeUrl("https://www.recipetineats.com/chocolate-chip-cookies/")).toBe(true);
    expect(isFastScrapeableRecipeUrl("https://www.whiskaffair.com/irani-chai-recipe/")).toBe(true);
  });

  it("enforces shared timeoutMs budget across Serper failure and Brave fallback", async () => {
    const calledProviders: string[] = [];

    // 1. Slow Serper consumes most of the 600ms budget before failing -> Brave fallback skipped (<400ms remaining)
    const slowFailFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("google.serper.dev")) {
        calledProviders.push("serper");
        await new Promise((r) => setTimeout(r, 280));
        return new Response("Serper error", { status: 500 });
      }
      if (url.includes("api.search.brave.com")) {
        calledProviders.push("brave");
        return new Response(
          JSON.stringify({
            web: {
              results: [
                {
                  url: "https://sallysbakingaddiction.com/brown-butter-cookies/",
                  title: "Brown Butter Cookies",
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const skippedRes = await searchWebResults({
      query: "brown butter cookies",
      num: 5,
      serperApiKey: "serper-key",
      braveApiKey: "brave-key",
      fetchImpl: slowFailFetch as unknown as typeof fetch,
      timeoutMs: 600,
    });
    expect(skippedRes.candidates).toHaveLength(0);
    expect(calledProviders).toEqual(["serper"]);

    // 2. Fast Serper failure leaves sufficient budget -> Brave fallback runs and succeeds
    const fastFallbackFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("google.serper.dev")) {
        return new Response("Serper error", { status: 500 });
      }
      if (url.includes("api.search.brave.com")) {
        return new Response(
          JSON.stringify({
            web: {
              results: [
                {
                  url: "https://sallysbakingaddiction.com/brown-butter-cookies/",
                  title: "Brown Butter Cookies",
                  description: "Chewy brown butter chocolate chip cookies.",
                },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const fallbackRes = await searchWebResults({
      query: "brown butter cookies",
      num: 5,
      serperApiKey: "serper-key",
      braveApiKey: "brave-key",
      fetchImpl: fastFallbackFetch as unknown as typeof fetch,
      timeoutMs: 1_200,
    });
    expect(fallbackRes.provider).toBe("brave");
    expect(fallbackRes.candidates).toHaveLength(1);
  });
});
