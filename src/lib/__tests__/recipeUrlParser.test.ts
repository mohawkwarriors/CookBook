import { describe, expect, it, vi } from "vitest";
import {
  cleanHtmlForLlm,
  extractRecipeFromHtml,
  extractYouTubeRecipeText,
  parseRecipeFromUrl,
  validateRecipeCompleteness,
} from "../recipeUrlParser";

describe("recipeUrlParser", () => {
  it("targets the recipe card in cleanHtmlForLlm even after 26,000+ chars of blog prose", () => {
    const storyProse = "<p>Growing up in my kitchen we loved baking chocolate chip cookies every fall. </p>".repeat(
      400
    );

    const wprmHtml = `
      <html><head><title>Best Chocolate Chip Cookies - Broma Bakery</title></head><body>
        ${storyProse}
        <div class="wprm-recipe-container">
          <h2>Ingredients</h2>
          <ul>
            <li>3/4 cup unsalted butter</li>
            <li>1 cup dark brown sugar</li>
            <li>1/4 cup granulated sugar</li>
            <li>1 egg + 1 egg yolk</li>
            <li>1 tbsp vanilla extract</li>
            <li>1 3/4 cups all-purpose flour</li>
            <li>3/4 tsp baking soda</li>
            <li>1 tsp kosher salt</li>
          </ul>
          <h2>Instructions</h2>
          <p>Brown the butter, whisk sugars, beat in egg, egg yolk, and vanilla, fold in dry ingredients.</p>
        </div>
      </body></html>
    `;

    const wprmSnippet = cleanHtmlForLlm(wprmHtml);
    expect(wprmSnippet).toContain("Best Chocolate Chip Cookies");
    expect(wprmSnippet).toContain("3/4 tsp baking soda");
    expect(wprmSnippet).toContain("1/4 cup granulated sugar");
    expect(wprmSnippet).toContain("1 tbsp vanilla extract");

    // Non-WPRM generic headings buried past 26k chars with a decoy TOC near the top
    const genericHtml = `
      <html><head><title>Grandma Cookies</title></head><body>
        <p>Jump to: Ingredients Instructions Nutrition</p>
        ${storyProse}
        <h2>Ingredients</h2>
        <ul>
          <li>2 cups all-purpose flour</li>
          <li>1 cup butter</li>
          <li>1 cup granulated sugar</li>
          <li>1 tsp baking soda</li>
        </ul>
        <h2>Instructions</h2>
        <p>Cream butter and sugar, add dry ingredients, bake until golden brown.</p>
      </body></html>
    `;
    const genericSnippet = cleanHtmlForLlm(genericHtml);
    expect(genericSnippet).toContain("Grandma Cookies");
    expect(genericSnippet).toContain("1 tsp baking soda");
    expect(genericSnippet).toContain("Cream butter and sugar");
  });

  it("falls back to WP Recipe Maker DOM extraction when JSON-LD and Microdata are absent", () => {
    const html = `
      <html>
        <head>
          <meta property="og:image" content="https://bromabakery.com/wp-content/uploads/cookies.jpg" />
        </head>
        <body>
          <div class="wprm-recipe-container">
            <h2 class="wprm-recipe-name">Brown Butter Chocolate Chip Cookies</h2>
            <span class="wprm-recipe-servings">15 cookies</span>
            <ul class="wprm-recipe-ingredients">
              <li class="wprm-recipe-ingredient">3/4 cup unsalted butter</li>
              <li class="wprm-recipe-ingredient">1 cup dark brown sugar</li>
              <li class="wprm-recipe-ingredient">1/4 cup granulated sugar</li>
            </ul>
            <ol class="wprm-recipe-instructions">
              <li class="wprm-recipe-instruction">
                <div class="wprm-recipe-instruction-text">Brown the butter in a saucepan.</div>
              </li>
              <li class="wprm-recipe-instruction">
                <div class="wprm-recipe-instruction-text">Bake at 350F for 9 minutes.</div>
              </li>
            </ol>
          </div>
        </body>
      </html>
    `;

    const extracted = extractRecipeFromHtml(html, "https://bromabakery.com/best-chocolate-chip-cookies/");
    expect(extracted).not.toBeNull();
    expect(extracted?.method).toBe("dom-recipe-card");
    expect(extracted?.recipe.title).toBe("Brown Butter Chocolate Chip Cookies");
    expect(extracted?.recipe.servings).toBe(15);
    expect(extracted?.recipe.ingredients).toHaveLength(3);
    expect(extracted?.recipe.instructions).toEqual([
      "Brown the butter in a saucepan.",
      "Bake at 350F for 9 minutes.",
    ]);
    expect(extracted?.recipe.imageUrl).toBe(
      "https://bromabakery.com/wp-content/uploads/cookies.jpg"
    );
  });

  it("refuses to guess from URL slug on HTTP 403 and never calls Gemini", async () => {
    let geminiCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("generativelanguage.googleapis.com")) {
        geminiCalls += 1;
        return new Response("Should not fabricate from slug", { status: 500 });
      }
      return new Response("Forbidden", { status: 403 });
    });

    const res = await parseRecipeFromUrl({
      url: "https://blocked-publisher.example.com/recipes/secret-cookies",
      geminiApiKey: "test-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res.ok).toBe(false);
    expect(res.status).toBe(502);
    expect(geminiCalls).toBe(0);
    expect(res.error).toContain("403");
  });

  it("catches abbreviated 4-ingredient Broma Bakery cookie output and passes complete recipes", () => {
    const truncated = validateRecipeCompleteness({
      ingredients: [
        { name: "Unsalted Butter", amount: 170, unit: "g" },
        { name: "All-purpose Flour", amount: 210, unit: "g" },
        { name: "Dark Brown Sugar", amount: 200, unit: "g" },
        { name: "Semi-sweet Chocolate", amount: 200, unit: "g" },
      ],
      instructions: [
        "Brown the unsalted butter in a skillet and cool slightly.",
        "Whisk dark brown sugar and granulated sugar with browned butter, then beat in egg, egg yolk, and vanilla extract.",
        "Fold in all-purpose flour, baking soda, and salt, then stir in semi-sweet chocolate.",
        "Scoop dough and bake at 350F.",
      ],
    });

    expect(truncated.ok).toBe(false);
    expect(truncated.missingIngredients).toEqual(
      expect.arrayContaining(["granulated/white sugar", "egg yolk", "eggs", "baking soda", "vanilla", "salt"])
    );

    const complete = validateRecipeCompleteness({
      ingredients: [
        { name: "Unsalted Butter", amount: 0.75, unit: "cup" },
        { name: "Dark Brown Sugar", amount: 1, unit: "cup" },
        { name: "Granulated Sugar", amount: 0.25, unit: "cup" },
        { name: "Large Egg", amount: 1, unit: "" },
        { name: "Egg Yolk", amount: 1, unit: "" },
        { name: "Vanilla Extract", amount: 1, unit: "tbsp" },
        { name: "All-purpose Flour", amount: 1.75, unit: "cups" },
        { name: "Baking Soda", amount: 0.75, unit: "tsp" },
        { name: "Salt", amount: 1, unit: "tsp" },
        { name: "Semi-sweet Chocolate Chips", amount: 1, unit: "cup" },
      ],
      instructions: [
        "Brown the unsalted butter in a skillet and cool slightly.",
        "Whisk dark brown sugar and granulated sugar with browned butter, then beat in egg, egg yolk, and vanilla extract.",
        "Fold in all-purpose flour, baking soda, and salt, then stir in chocolate chips.",
        "Scoop dough and bake at 350F.",
      ],
    });

    expect(complete.ok).toBe(true);
    expect(complete.missingIngredients).toEqual([]);

    // Savory recipe without baking items should not false-positive when buttering a pan or dusting a counter
    const savoryValid = validateRecipeCompleteness({
      ingredients: [
        { name: "Pizza Dough", amount: 1, unit: "ball" },
        { name: "Tomato Sauce", amount: 0.5, unit: "cup" },
        { name: "Fresh Mozzarella", amount: 6, unit: "oz" },
      ],
      instructions: [
        "Lightly flour the counter and stretch pizza dough.",
        "Lightly butter the pan, spoon tomato sauce over dough, top with mozzarella, and bake.",
      ],
    });
    expect(savoryValid.ok).toBe(true);
  });

  it("extracts YouTube creator shortDescription cleanly and rejects videos lacking recipe text", async () => {
    const validHtml = `<html><head><title>Irani Chai | Ranveer Brar - YouTube</title></head><body><script>var ytInitialPlayerResponse = {"videoDetails":{"shortDescription":"Authentic Hyderabadi Irani Chai Ingredients:\\n2 cups whole milk\\n3 tbsp Assam black tea\\n4 crushed green cardamom pods\\n2 tbsp khoya\\n\\nInstructions:\\n1. Reduce milk and khoya for 10 minutes."}};</script></body></html>`;
    const shortHtml = `<html><head><title>Short Clip - YouTube</title></head><body><script>{"videoDetails":{"shortDescription":"Subscribe for more!"}}</script></body></html>`;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("valid123")) {
        return new Response(validHtml, { status: 200, headers: { "Content-Type": "text/html" } });
      }
      return new Response(shortHtml, { status: 200, headers: { "Content-Type": "text/html" } });
    });

    const validRes = await extractYouTubeRecipeText(
      "https://www.youtube.com/watch?v=valid123456",
      fetchMock as unknown as typeof fetch
    );
    expect(validRes).not.toBeNull();
    expect(validRes?.title).toBe("Irani Chai | Ranveer Brar");
    expect(validRes?.description).toContain("3 tbsp Assam black tea");

    const invalidRes = await extractYouTubeRecipeText(
      "https://www.youtube.com/watch?v=short123456",
      fetchMock as unknown as typeof fetch
    );
    expect(invalidRes).toBeNull();
  });

  it("preserves exact verbatim source grams from JSON-LD dual units, 'and' fractions, mixed notes, and WPRM converted payloads", async () => {
    const html = `<!doctype html><html><head>
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Recipe",
        "name": "Broma & Sally Integrity Cookies",
        "recipeYield": "15 cookies",
        "totalTime": "PT45M",
        "recipeIngredient": [
          "3/4 cup (168g) unsalted butter*",
          "1 cup (212g) packed light brown sugar",
          "1 and 1/3 cups (166g) all-purpose flour",
          "1/2 cup (8 Tbsp; 113g) unsalted butter, softened",
          "1 1/4 cups (210g) semisweet chocolate chips (or roughly chopped chocolate)",
          "1 cup (113g, softened) cream cheese",
          "20 phyllo sheets (227g)",
          "1 cup oat flour"
        ],
        "recipeInstructions": [
          "Mix butter and sugars.",
          "Fold in flour and chocolate chips, then bake."
        ]
      }
      </script>
      <script>
        window.wprm_recipes = {"recipe-1":{"name":"Broma & Sally Integrity Cookies","ingredients":[{"name":"oat flour","amount":"1","unit":"cup","converted":{"2":{"amount":"92","unit":"g"}}}]}};
      </script>
    </head><body></body></html>`;

    const extracted = extractRecipeFromHtml(html, "https://example.com/cookies/");
    expect(extracted?.recipe).toBeDefined();
    const ings = extracted!.recipe!.ingredients;

    expect(ings[0]).toMatchObject({ name: "unsalted butter*", amount: 0.75, unit: "cup", gramAmount: 168, gramSource: "source" });
    expect(ings[1]).toMatchObject({ name: "packed light brown sugar", amount: 1, unit: "cup", gramAmount: 212, gramSource: "source" });
    expect(ings[2]).toMatchObject({ name: "all-purpose flour", amount: 1.333, unit: "cups", gramAmount: 166, gramSource: "source" });
    expect(ings[3]).toMatchObject({ name: "unsalted butter, softened", amount: 0.5, unit: "cup", gramAmount: 113, gramSource: "source" });
    expect(ings[4]).toMatchObject({
      name: "semisweet chocolate chips (or roughly chopped chocolate)",
      amount: 1.25,
      unit: "cups",
      gramAmount: 210,
      gramSource: "source",
    });
    expect(ings[5]).toMatchObject({
      name: "cream cheese (softened)",
      amount: 1,
      unit: "cup",
      gramAmount: 113,
      gramSource: "source",
    });
    expect(ings[6]).toMatchObject({ name: "phyllo sheets", amount: 20, unit: "", gramAmount: 227, gramSource: "source" });
    expect(ings[7]).toMatchObject({ name: "oat flour", amount: 1, unit: "cup", gramAmount: 92, gramSource: "source" });
  });
});
