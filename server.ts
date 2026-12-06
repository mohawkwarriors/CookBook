import express from "express";
import path from "path";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import { cleanDishQuery, searchEditorialFoodImages } from "./src/lib/editorialImageSearch";
import { parseRecipeFromUrl } from "./src/lib/recipeUrlParser";
import { generateRecipeFromPreferences, searchTopRecipes } from "./src/lib/geminiRecipes";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json());
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err && err.type === "entity.parse.failed" && req.path.startsWith("/api/")) {
    res.setHeader("Cache-Control", "no-store");
    res.status(400).json({ error: "Invalid JSON request body." });
    return;
  }
  next(err);
});

// API Routes
app.options("/api/parse-url", (_req, res) => {
  res.setHeader("Allow", "POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  res.status(204).end();
});

app.post("/api/parse-url", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const rawUrl = typeof req.body?.url === "string" ? req.body.url : "";

  try {
    const result = await parseRecipeFromUrl({
      url: rawUrl,
      geminiApiKey: process.env.GEMINI_API_KEY,
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.json(result.recipe);
  } catch (error: any) {
    console.error("Scraper / Parser Error:", error);
    res.status(500).json({ error: error?.message || "An error occurred while parsing the URL." });
  }
});

app.all("/api/parse-url", (_req, res) => {
  res.setHeader("Allow", "POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  res.status(405).json({ error: "Method not allowed. Use POST." });
});

app.post("/api/generate-recipe", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const result = await generateRecipeFromPreferences({
    preferences: req.body?.preferences,
    geminiApiKey: process.env.GEMINI_API_KEY,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.data);
});

app.post("/api/search-top-recipes", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const rawMode = req.body?.mode;
  const mode =
    rawMode === "authentic" || rawMode === "quick" || rawMode === "community"
      ? rawMode
      : "all";
  const excludeTitles = Array.isArray(req.body?.excludeTitles)
    ? req.body.excludeTitles
        .filter((item: unknown): item is string => typeof item === "string")
        .map((s: string) => s.trim())
        .filter(Boolean)
        .slice(0, 30)
    : undefined;
  const excludeUrls = Array.isArray(req.body?.excludeUrls)
    ? req.body.excludeUrls
        .filter((item: unknown): item is string => typeof item === "string")
        .map((s: string) => s.trim())
        .filter(Boolean)
        .slice(0, 30)
    : undefined;

  const result = await searchTopRecipes({
    query: typeof req.body?.query === "string" ? req.body.query : "",
    offset: typeof req.body?.offset === "number" ? req.body.offset : 0,
    mode,
    excludeTitles,
    excludeUrls,
    geminiApiKey: process.env.GEMINI_API_KEY,
    serperApiKey: process.env.SERPER_API_KEY,
    braveApiKey: process.env.BRAVE_SEARCH_API_KEY,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.data);
});

app.get("/api/search-recipe-images", async (req, res) => {
  const q = String(req.query.q || "").trim();
  const cuisine = String(req.query.cuisine || "").trim();
  const fresh = req.query.fresh === "1";

  const serperKey = process.env.SERPER_API_KEY;
  const braveKey = process.env.BRAVE_SEARCH_API_KEY;
  const configured = {
    serper: Boolean(serperKey?.trim()),
    brave: Boolean(braveKey?.trim()),
  };

  if (!q) {
    res.setHeader("Cache-Control", "no-store");
    res.json({ photos: [], provider: "none", configured });
    return;
  }

  // 1. Primary: High-res editorial food-blog search via Serper.dev or Brave Search API
  if (configured.serper || configured.brave) {
    const result = await searchEditorialFoodImages({
      query: q,
      cuisine,
      serperKey,
      braveKey,
      maxResults: 10,
    });
    res.setHeader(
      "Cache-Control",
      !fresh && result.photos.length > 0 ? "public, max-age=3600" : "no-store"
    );
    if (result.photos.length > 0 || result.error) {
      res.json(result);
      return;
    }
  }

  const cleaned = cleanDishQuery(q);
  const badFallbackWords = [
    "logo", "icon", "flag", "map", "diagram", "coat of arms", "blason", "portrait",
    "building", "station", "caniparc", "park", "street", "road", "bridge", "church",
    "cathedral", "statue", "monument", "sign", "dump", "hotel", "museum", "castle",
    "house", "river", "city", "town", "village", "train", "airport", "school",
    "cemetery", "stamp", "marka", "coin",
  ];

  // 2. Fallback when no SERPER_API_KEY / BRAVE_SEARCH_API_KEY is configured yet
  const photos: { url: string; label: string; source: string }[] = [];
  const seen = new Set<string>();
  const addPhoto = (url: string, label: string, source: string) => {
    if (!url || seen.has(url)) return;
    const lower = url.toLowerCase();
    const labelLower = label.toLowerCase();
    if (lower.endsWith(".svg") || lower.includes(".svg/") || lower.endsWith(".pdf")) return;
    if (badFallbackWords.some((w) => labelLower.includes(w) || lower.includes(w))) return;
    seen.add(url);
    photos.push({ url, label, source });
  };

  try {
    const qualifiedQuery =
      cuisine && cuisine !== "All" && cuisine !== "Other"
        ? `${cleaned} ${cuisine} (food OR dish OR soup OR cuisine OR recipe)`
        : `${cleaned} (food OR dish OR soup OR cuisine OR recipe)`;

    const [wikiPageRes, commonsRes] = await Promise.allSettled([
      fetch(
        `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
          `${cleaned} food OR dish OR soup`
        )}&gsrlimit=6&prop=pageimages&piprop=thumbnail&pithumbsize=800&format=json`
      ).then((r) => (r.ok ? r.json() : null)),
      fetch(
        `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
          qualifiedQuery
        )}&gsrlimit=8&prop=imageinfo&iiprop=url|mime&iiurlwidth=800&format=json`
      ).then((r) => (r.ok ? r.json() : null)),
    ]);

    if (wikiPageRes.status === "fulfilled" && wikiPageRes.value?.query?.pages) {
      for (const page of Object.values(wikiPageRes.value.query.pages) as any[]) {
        if (page?.thumbnail?.source) {
          addPhoto(page.thumbnail.source, page.title || cleaned, "Wikipedia");
        }
      }
    }

    if (commonsRes.status === "fulfilled" && commonsRes.value?.query?.pages) {
      for (const page of Object.values(commonsRes.value.query.pages) as any[]) {
        const info = page?.imageinfo?.[0];
        if (info?.mime?.startsWith("image/") && info.mime !== "image/svg+xml") {
          addPhoto(
            info.thumburl || info.url,
            (page.title || cleaned).replace(/^File:/i, "").replace(/\.[^.]+$/, ""),
            "Wikimedia"
          );
        }
      }
    }
  } catch (err) {
    console.warn("Fallback image search error:", err);
  }

  res.setHeader("Cache-Control", "no-store");
  res.json({ photos: photos.slice(0, 6), provider: "wikimedia", configured });
});

// Configure Vite integration or static file serving
async function configureServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "custom",
    });
    app.use(vite.middlewares);

    app.get("*", async (req, res, next) => {
      if (req.path.startsWith("/api/")) {
        return next();
      }
      try {
        const fs = await import("fs");
        const htmlPath = path.resolve(process.cwd(), "index.html");
        let html = fs.readFileSync(htmlPath, "utf-8");
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ "Content-Type": "text/html" }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/")) {
        res.setHeader("Cache-Control", "no-store");
        res.status(404).json({ error: "API route not found." });
        return;
      }
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

configureServer();
