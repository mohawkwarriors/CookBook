import { searchEditorialFoodImages } from "./src/lib/editorialImageSearch";
import { parseRecipeFromUrl } from "./src/lib/recipeUrlParser";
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
import { PushSubscriptionData, sendWebPushNotification, WebPushPayload } from "./src/lib/webPush";

interface DurableObjectStubLike {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

interface DurableObjectStorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
  list<T = unknown>(options?: { prefix?: string }): Promise<Map<string, T>>;
  setAlarm(scheduledTime: number | Date): Promise<void>;
  deleteAlarm(): Promise<void>;
}

interface DurableObjectStateLike {
  storage: DurableObjectStorageLike;
}

interface WorkerEnv {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  SERPER_API_KEY?: string;
  BRAVE_SEARCH_API_KEY?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  TIMER_ALARMS?: DurableObjectNamespaceLike;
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
              hitHeaders.set("Cache-Control", "no-store");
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

    if (normalizedPath === "/api/timers/vapid-public-key") {
      if (request.method !== "GET") {
        return Response.json(
          { error: "Method not allowed. Use GET." },
          { status: 405, headers: { Allow: "GET", "Cache-Control": "no-store" } }
        );
      }
      const vapid = getVapidConfig(env);
      return Response.json(
        vapid.enabled ? { enabled: true, publicKey: vapid.publicKey } : { enabled: false, publicKey: null },
        { headers: { "Cache-Control": "public, max-age=300" } }
      );
    }

    if (normalizedPath === "/api/timers/schedule" || normalizedPath === "/api/timers/cancel") {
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
      if (!env.TIMER_ALARMS || !getVapidConfig(env).enabled) {
        return Response.json(
          { error: "Timer push notifications are not configured on this server." },
          { status: 503, headers: { "Cache-Control": "no-store" } }
        );
      }

      let body: unknown = null;
      try {
        body = await request.json();
      } catch {
        return Response.json(
          { error: "Invalid JSON request body." },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }

      if (normalizedPath === "/api/timers/schedule") {
        const parsed = parseScheduleTimerRequest(body);
        if (!parsed.ok) {
          return Response.json(
            { error: parsed.error },
            { status: 400, headers: { "Cache-Control": "no-store" } }
          );
        }
        const routeHash = await hashEndpointForRouting(parsed.data.subscription.endpoint);
        const stub = env.TIMER_ALARMS.get(env.TIMER_ALARMS.idFromName(routeHash));
        return stub.fetch("https://timer-alarm.internal/schedule", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        });
      }

      const parsed = parseCancelTimerRequest(body);
      if (!parsed.ok) {
        return Response.json(
          { error: parsed.error },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }
      const routeHash = await hashEndpointForRouting(parsed.data.endpoint);
      const stub = env.TIMER_ALARMS.get(env.TIMER_ALARMS.idFromName(routeHash));
      return stub.fetch("https://timer-alarm.internal/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
    }

    return env.ASSETS.fetch(request);
  },
};

interface StoredAlarmRecord {
  timerId: string;
  revision: string;
  endTimeMs: number;
  subscription: PushSubscriptionData;
  payload: WebPushPayload;
  attempts: number;
}

const ALARM_KEY_PREFIX = "t:";
const MAX_ALARM_ATTEMPTS = 3;

export class TimerAlarmDO {
  private readonly state: DurableObjectStateLike;
  private readonly env: WorkerEnv;

  constructor(state: DurableObjectStateLike, env: WorkerEnv) {
    this.state = state;
    this.env = env;
  }

  private async syncNextAlarm(): Promise<void> {
    const records = await this.state.storage.list<StoredAlarmRecord>({ prefix: ALARM_KEY_PREFIX });
    let earliest = Infinity;
    for (const record of records.values()) {
      if (record.endTimeMs < earliest) earliest = record.endTimeMs;
    }
    if (Number.isFinite(earliest)) {
      await this.state.storage.setAlarm(Math.max(Date.now() + 500, earliest));
    } else {
      await this.state.storage.deleteAlarm();
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/schedule" && request.method === "POST") {
      const parsed = parseScheduleTimerRequest(await request.json());
      if (!parsed.ok) {
        return Response.json({ error: parsed.error }, { status: 400 });
      }
      const key = `${ALARM_KEY_PREFIX}${parsed.data.timerId}`;
      const existing = await this.state.storage.get<StoredAlarmRecord>(key);

      if (!existing) {
        const all = await this.state.storage.list<StoredAlarmRecord>({ prefix: ALARM_KEY_PREFIX });
        if (all.size >= MAX_TIMERS_PER_DEVICE) {
          return Response.json(
            { error: "Maximum active timers reached for this device." },
            { status: 429 }
          );
        }
      }

      // Compute endTimeMs strictly from server clock to avoid client clock skew
      const endTimeMs = Date.now() + parsed.data.remainingMs;
      const record: StoredAlarmRecord = {
        timerId: parsed.data.timerId,
        revision: parsed.data.revision,
        endTimeMs,
        subscription: parsed.data.subscription,
        payload: parsed.data.payload,
        attempts: 0,
      };
      await this.state.storage.put(key, record);
      await this.syncNextAlarm();

      return Response.json(
        { ok: true, timerId: record.timerId, endTimeMs: record.endTimeMs },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (url.pathname === "/cancel" && request.method === "POST") {
      const parsed = parseCancelTimerRequest(await request.json());
      if (!parsed.ok) {
        return Response.json({ error: parsed.error }, { status: 400 });
      }
      const key = `${ALARM_KEY_PREFIX}${parsed.data.timerId}`;
      const existing = await this.state.storage.get<StoredAlarmRecord>(key);
      if (existing && (!parsed.data.revision || existing.revision === parsed.data.revision)) {
        await this.state.storage.delete(key);
        await this.syncNextAlarm();
      }
      return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    }

    return Response.json({ error: "Not found." }, { status: 404 });
  }

  async alarm(): Promise<void> {
    const vapid = getVapidConfig(this.env);
    const now = Date.now();
    const records = await this.state.storage.list<StoredAlarmRecord>({ prefix: ALARM_KEY_PREFIX });

    for (const [key, record] of records.entries()) {
      if (record.endTimeMs > now + 1500) continue;

      if (!vapid.enabled) {
        await this.state.storage.delete(key);
        continue;
      }

      const persistAlarmOutcome = async (shouldDelete: boolean, nextAttempts: number) => {
        // Re-check stored revision before mutating storage: a concurrent /schedule request
        // during the async push fetch could have replaced this key with a newer timer revision.
        const current = await this.state.storage.get<StoredAlarmRecord>(key);
        if (!current || current.revision !== record.revision) {
          return;
        }
        if (shouldDelete) {
          await this.state.storage.delete(key);
        } else {
          await this.state.storage.put(key, {
            ...current,
            attempts: nextAttempts,
            endTimeMs: Date.now() + 15_000 * nextAttempts,
          });
        }
      };

      try {
        const result = await sendWebPushNotification({
          subscription: record.subscription,
          payload: record.payload,
          vapidPublicKey: vapid.publicKey,
          vapidPrivateKey: vapid.privateKey,
          vapidSubject: vapid.subject,
          ttlSeconds: 300,
          urgency: "high",
        });

        if (result.ok || result.expired) {
          await persistAlarmOutcome(true, record.attempts);
        } else {
          const nextAttempts = record.attempts + 1;
          await persistAlarmOutcome(nextAttempts >= MAX_ALARM_ATTEMPTS, nextAttempts);
        }
      } catch {
        const nextAttempts = record.attempts + 1;
        await persistAlarmOutcome(nextAttempts >= MAX_ALARM_ATTEMPTS, nextAttempts);
      }
    }

    await this.syncNextAlarm();
  }
}
