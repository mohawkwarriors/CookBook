import express from "express";
import path from "path";
import dns from "dns/promises";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import { cleanDishQuery, searchEditorialFoodImages } from "./src/lib/editorialImageSearch";
import { isBlockedHost, parseRecipeFromUrl } from "./src/lib/recipeUrlParser";
import {
  convertIngredientsWithGemini,
  fetchRecipeDetails,
  generateRecipeFromPreferences,
  searchTopRecipes,
} from "./src/lib/geminiRecipes";
import {
  getVapidConfig,
  hashEndpointForRouting,
  MAX_TIMERS_PER_DEVICE,
  parseCancelTimerRequest,
  parseScheduleTimerRequest,
} from "./src/lib/timerApiValidation";
import { sendWebPushNotification } from "./src/lib/webPush";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

/**
 * Resolves DNS records for a target hostname and blocks any domain resolving to
 * loopback, private RFC1918/ULA, link-local, or cloud metadata IPs (prevents DNS rebinding SSRF).
 */
async function validateResolvedHostDns(
  hostname: string
): Promise<{ ok: boolean; error?: string }> {
  const cleanHost = hostname.trim().replace(/^\[|\]$/g, "");
  if (!cleanHost || isBlockedHost(cleanHost)) {
    return { ok: false, error: "Private or local network URLs cannot be imported." };
  }

  try {
    const records = await dns.lookup(cleanHost, { all: true, verbatim: true });
    if (!records || records.length === 0) {
      return { ok: false, error: "Could not resolve that website address." };
    }
    for (const rec of records) {
      if (isBlockedHost(rec.address)) {
        return { ok: false, error: "Private or local network URLs cannot be imported." };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Could not resolve that website address." };
  }
}

// Lightweight sliding-window in-memory rate limiter for /api/* routes
const RATE_LIMIT_WINDOW_MS = 60_000;
const HEAVY_API_ROUTES = new Set([
  "/api/parse-url",
  "/api/generate-recipe",
  "/api/search-top-recipes",
  "/api/fetch-recipe-details",
  "/api/convert-ingredients",
]);
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

function apiRateLimitMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (req.method === "OPTIONS" || !req.path.startsWith("/api/")) {
    next();
    return;
  }

  const now = Date.now();
  const isHeavy = HEAVY_API_ROUTES.has(req.path);
  const maxRequests = isHeavy ? 25 : 80;
  const ip =
    (typeof req.headers["x-forwarded-for"] === "string"
      ? req.headers["x-forwarded-for"].split(",")[0].trim()
      : "") ||
    req.socket?.remoteAddress ||
    "unknown";
  const key = `${ip}:${isHeavy ? "heavy" : "general"}`;

  // Bound memory if many distinct IPs hit the server
  if (rateLimitBuckets.size > 5_000) {
    for (const [k, v] of rateLimitBuckets.entries()) {
      if (v.resetAt <= now) rateLimitBuckets.delete(k);
    }
  }

  const entry = rateLimitBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    rateLimitBuckets.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    next();
    return;
  }

  if (entry.count >= maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Retry-After", String(retryAfterSec));
    res.status(429).json({
      error: "Too many requests. Please wait a moment and try again.",
    });
    return;
  }

  entry.count += 1;
  next();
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

app.use(express.json());
app.use(apiRateLimitMiddleware);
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
      geminiModel: process.env.GEMINI_MODEL,
      validateResolvedHost: validateResolvedHostDns,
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
    geminiModel: process.env.GEMINI_MODEL,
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
    geminiModel: process.env.GEMINI_MODEL,
    serperApiKey: process.env.SERPER_API_KEY,
    braveApiKey: process.env.BRAVE_SEARCH_API_KEY,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  const serverTiming = buildServerTimingHeader(result.data?.searchMeta?.timingsMs);
  if (serverTiming) {
    res.setHeader("Server-Timing", serverTiming);
  }
  res.json(result.data);
});

app.options("/api/fetch-recipe-details", (_req, res) => {
  res.setHeader("Allow", "POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  res.status(204).end();
});

app.post("/api/fetch-recipe-details", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const body = req.body as Record<string, unknown> | undefined;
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
    geminiApiKey: process.env.GEMINI_API_KEY,
    geminiModel: process.env.GEMINI_MODEL,
    serperApiKey: process.env.SERPER_API_KEY,
    braveApiKey: process.env.BRAVE_SEARCH_API_KEY,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.data);
});

app.all("/api/fetch-recipe-details", (_req, res) => {
  res.setHeader("Allow", "POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  res.status(405).json({ error: "Method not allowed. Use POST." });
});

app.options("/api/convert-ingredients", (_req, res) => {
  res.setHeader("Allow", "POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  res.status(204).end();
});

app.post("/api/convert-ingredients", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const result = await convertIngredientsWithGemini({
    ingredients: Array.isArray(req.body?.ingredients) ? req.body.ingredients : [],
    geminiApiKey: process.env.GEMINI_API_KEY,
    geminiModel: process.env.GEMINI_MODEL,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.data);
});

app.all("/api/convert-ingredients", (_req, res) => {
  res.setHeader("Allow", "POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  res.status(405).json({ error: "Method not allowed. Use POST." });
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

// Local dev timer push routes (mirrors Cloudflare Durable Object TimerAlarmDO)
const devTimerAlarms = new Map<
  string,
  Map<string, { revision: string; handle: ReturnType<typeof setTimeout> }>
>();

app.get("/api/timers/vapid-public-key", (_req, res) => {
  const vapid = getVapidConfig(process.env);
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json(vapid.enabled ? { enabled: true, publicKey: vapid.publicKey } : { enabled: false, publicKey: null });
});

app.post("/api/timers/schedule", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const vapid = getVapidConfig(process.env);
  if (!vapid.enabled) {
    res.status(503).json({ error: "Timer push notifications are not configured on this server." });
    return;
  }

  const parsed = parseScheduleTimerRequest(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const deviceKey = await hashEndpointForRouting(parsed.data.subscription.endpoint);
  let bucket = devTimerAlarms.get(deviceKey);
  if (!bucket) {
    bucket = new Map();
    devTimerAlarms.set(deviceKey, bucket);
  }

  const existing = bucket.get(parsed.data.timerId);
  if (!existing && bucket.size >= MAX_TIMERS_PER_DEVICE) {
    res.status(429).json({ error: "Maximum active timers reached for this device." });
    return;
  }
  if (existing) {
    clearTimeout(existing.handle);
  }

  const endTimeMs = Date.now() + parsed.data.remainingMs;
  const { timerId, revision, subscription, payload } = parsed.data;
  const handle = setTimeout(async () => {
    const currentBucket = devTimerAlarms.get(deviceKey);
    const current = currentBucket?.get(timerId);
    if (!current || current.revision !== revision) return;
    currentBucket?.delete(timerId);
    if (currentBucket && currentBucket.size === 0) {
      devTimerAlarms.delete(deviceKey);
    }
    try {
      await sendWebPushNotification({
        subscription,
        payload,
        vapidPublicKey: vapid.publicKey,
        vapidPrivateKey: vapid.privateKey,
        vapidSubject: vapid.subject,
        ttlSeconds: 300,
        urgency: "high",
      });
    } catch (err) {
      console.warn("Dev Web Push delivery error:", err);
    }
  }, Math.min(parsed.data.remainingMs, 2_147_483_647));

  bucket.set(timerId, { revision, handle });
  res.json({ ok: true, timerId, endTimeMs });
});

app.post("/api/timers/cancel", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const parsed = parseCancelTimerRequest(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const deviceKey = await hashEndpointForRouting(parsed.data.endpoint);
  const bucket = devTimerAlarms.get(deviceKey);
  const existing = bucket?.get(parsed.data.timerId);
  if (existing && (!parsed.data.revision || existing.revision === parsed.data.revision)) {
    clearTimeout(existing.handle);
    bucket!.delete(parsed.data.timerId);
    if (bucket!.size === 0) {
      devTimerAlarms.delete(deviceKey);
    }
  }
  res.json({ ok: true });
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
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          const normalized = filePath.replace(/\\/g, "/");
          if (normalized.includes("/assets/")) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          } else if (
            normalized.endsWith("/index.html") ||
            normalized.endsWith("/sw.js") ||
            normalized.endsWith("/registerSW.js") ||
            normalized.endsWith("/manifest.webmanifest")
          ) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      })
    );
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/")) {
        res.setHeader("Cache-Control", "no-store");
        res.status(404).json({ error: "API route not found." });
        return;
      }
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

configureServer();
