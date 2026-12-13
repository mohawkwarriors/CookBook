import { SearchFocusMode } from "../types";

export type WebSearchBucket = "web" | "community" | "video";

export interface WebSearchCandidate {
  url: string;
  title: string;
  snippet: string;
  bucket: WebSearchBucket;
  rating?: number;
  ratingCount?: number;
}

export interface WebSearchQuerySpec {
  bucket: WebSearchBucket;
  q: string;
  num: number;
  page: number;
}

export const TRUSTED_CULINARY_SOURCES: Record<string, string> = {
  // Editorial & Culinary Science (open access)
  "seriouseats.com": "Serious Eats",
  "cookwell.com": "Cook Well",
  "gugafoods.com": "Guga Foods",
  "sousvideeverything.com": "Guga Foods",
  "joshuaweissman.com": "Joshua Weissman",
  "altonbrown.com": "Alton Brown",
  "gordonramsay.com": "Gordon Ramsay",
  "food52.com": "Food52",
  "kingarthurbaking.com": "King Arthur Baking",
  "sallysbakingaddiction.com": "Sally's Baking Addiction",
  "bromabakery.com": "Broma Bakery",
  "handletheheat.com": "Handle the Heat",
  "preppykitchen.com": "Preppy Kitchen",
  "sugarspunrun.com": "Sugar Spun Run",
  "tastesbetterfromscratch.com": "Tastes Better From Scratch",
  "natashaskitchen.com": "Natasha's Kitchen",
  "spendwithpennies.com": "Spend With Pennies",
  "cafedelites.com": "Cafe Delites",
  "damndelicious.net": "Damn Delicious",
  "smittenkitchen.com": "Smitten Kitchen",
  "recipetineats.com": "RecipeTin Eats",
  "simplyrecipes.com": "Simply Recipes",
  "bbcgoodfood.com": "BBC Good Food",
  "saveur.com": "Saveur",
  "foodandwine.com": "Food & Wine",
  "ottolenghi.co.uk": "Ottolenghi",
  "nigella.com": "Nigella Lawson",
  "thekitchn.com": "The Kitchn",
  "allrecipes.com": "Allrecipes",
  "foodnetwork.com": "Food Network",
  "budgetbytes.com": "Budget Bytes",
  "onceuponachef.com": "Once Upon a Chef",
  "loveandlemons.com": "Love and Lemons",
  "minimalistbaker.com": "Minimalist Baker",
  "cookieandkate.com": "Cookie and Kate",
  "feastingathome.com": "Feasting at Home",
  "pinchofyum.com": "Pinch of Yum",
  "rainbowplantlife.com": "Rainbow Plant Life",

  // South Asian / Desi / Hyderabadi / Pakistani
  "teaforturmeric.com": "Tea for Turmeric",
  "indianhealthyrecipes.com": "Swasthi's Recipes",
  "hebbarskitchen.com": "Hebbar's Kitchen",
  "vegrecipesofindia.com": "Veg Recipes of India",
  "dassanasvegrecipes.com": "Dassana's Veg Recipes",
  "whiskaffair.com": "Whisk Affair",
  "ministryofcurry.com": "Ministry of Curry",
  "fatimacooks.net": "Fatima Cooks",
  "ranveerbrar.com": "Chef Ranveer Brar",
  "dishoom.com": "Dishoom",
  "khadak.com": "Khadak",
  "bongeats.com": "Bong Eats",
  "bong-eats.com": "Bong Eats",
  "cookwithmanali.com": "Cook With Manali",
  "spicecravings.com": "Spice Cravings",
  "myheartbeets.com": "My Heart Beets",
  "pipingpotcurry.com": "Piping Pot Curry",
  "archanaskitchen.com": "Archana's Kitchen",
  "tarladalal.com": "Tarla Dalal",
  "homecookingshow.in": "HomeCookingShow",
  "yummytummyaarthi.com": "Yummy Tummy Aarthi",
  "milkandcardamom.com": "Milk & Cardamom",
  "flourandspiceblog.com": "Flour & Spice",
  "foodfusion.com": "Food Fusion",
  "kunfoods.com": "Kun Foods",
  "sanjeevkapoor.com": "Sanjeev Kapoor",
  "kabitaskitchen.com": "Kabita's Kitchen",
  "nishamadhulika.com": "Nisha Madhulika",
  "playfulcooking.com": "Playful Cooking",

  // Persian / Middle Eastern / Levantine / Turkish / Afghan
  "persianmama.com": "Persian Mama",
  "cookingwithayeh.com": "Cooking With Ayeh",
  "thedeliciouscrescent.com": "The Delicious Crescent",
  "unicornsinthekitchen.com": "Unicorns in the Kitchen",
  "themediterraneandish.com": "The Mediterranean Dish",
  "feelgoodfoodie.net": "Feel Good Foodie",
  "afghancooks.com": "Afghan Cooks",
  "zaatarandzaytoun.com": "Zaatar & Zaytoun",
  "tasteofbeirut.com": "Taste of Beirut",
  "middleeats.co": "Middle Eats",
  "moribyan.com": "Moribyan",
  "turkuazkitchen.com": "Turkuaz Kitchen",
  "cardamomandtea.com": "Cardamom and Tea",
  "hungrypaprikas.com": "Hungry Paprikas",
  "mypersiankitchen.com": "My Persian Kitchen",
  "littlespicejar.com": "Little Spice Jar",

  // East / SE Asian / Latin / World
  "thewoksoflife.com": "The Woks of Life",
  "justonecookbook.com": "Just One Cookbook",
  "maangchi.com": "Maangchi",
  "hot-thai-kitchen.com": "Hot Thai Kitchen",
  "madewithlau.com": "Made With Lau",
  "omnivorescookbook.com": "Omnivore's Cookbook",
  "redhousespice.com": "Red House Spice",
  "rasamalaysia.com": "Rasa Malaysia",
  "mexicoinmykitchen.com": "Mexico in My Kitchen",
  "rickbayless.com": "Rick Bayless",
  "patijinich.com": "Pati Jinich",
  "isabeleats.com": "Isabel Eats",
  "196flavors.com": "196 Flavors",
  "africanbites.com": "African Bites",
};

const VALID_CUISINES = [
  "Desi",
  "Persian",
  "Middle Eastern",
  "American",
  "Italian",
  "Mexican",
  "Asian",
  "Thai",
  "Mediterranean",
  "French",
  "Japanese",
  "Caribbean",
  "Other",
] as const;

const VALID_MEAL_TYPES = [
  "Starter",
  "Main",
  "Side",
  "Drink",
  "Dessert",
  "Snack",
] as const;

export type ValidMealType = (typeof VALID_MEAL_TYPES)[number];

const NON_SCRAPEABLE_DOMAINS = [
  "pinterest.",
  "pinimg.com",
  "instagram.com",
  "tiktok.com",
  "facebook.com",
  "fbcdn.net",
  "reddit.com",
  "redd.it",
  "youtube.com",
  "youtu.be",
  "wikipedia.org",
  "wikimedia.org",
  "amazon.com",
  "walmart.com",
  "target.com",
  "etsy.com",
  "ebay.com",
  "quora.com",
];

const PAYWALLED_RECIPE_DOMAINS = [
  "nytimes.com",
  "cooking.nytimes.com",
  "americastestkitchen.com",
  "cooksillustrated.com",
  "cookscountry.com",
  "bonappetit.com",
  "epicurious.com",
  "177milkstreet.com",
  "milkstreet.com",
  "mob.co.uk",
  "washingtonpost.com",
  "wsj.com",
  "ft.com",
  "newyorker.com",
  "telegraph.co.uk",
  "thetimes.co.uk",
  "latimes.com",
  "sfchronicle.com",
  "masterclass.com",
];

const BOT_SENSITIVE_OPEN_DOMAINS = [
  "seriouseats.com",
  "foodandwine.com",
  "foodnetwork.com",
  "food52.com",
  "allrecipes.com",
];

const BLOCKED_IMAGE_DOMAINS = [
  "shutterstock.com",
  "alamy.com",
  "gettyimages.com",
  "istockphoto.com",
  "dreamstime.com",
  "123rf.com",
  "depositphotos.com",
  "vecteezy.com",
  "freepik.com",
  "stock.adobe.com",
  "pinterest.com",
  "pinimg.com",
  "instagram.com",
  "tiktok.com",
  "facebook.com",
  "fbcdn.net",
  "reddit.com",
  "redd.it",
];

const TRACKING_QUERY_PARAMS = new Set([
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "ref",
  "igshid",
]);

function resolveFetch(customFetch?: typeof fetch): typeof fetch {
  if (customFetch) {
    return (...args: Parameters<typeof fetch>) => customFetch(...args);
  }
  return (...args: Parameters<typeof fetch>) => fetch(...args);
}

function getHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

function matchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function isVertexGroundingRedirect(parsed: URL): boolean {
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();
  return host.includes("vertexaisearch.cloud.google.com") || path.includes("grounding-api-redirect");
}

export function isJamieOliverContent(text: string): boolean {
  const lower = (text || "").toLowerCase();
  return lower.includes("jamie oliver") || lower.includes("jamieoliver.com");
}

export function normalizeSpecificHttpUrl(raw?: string): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return "";
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    ? trimmed
    : trimmed.includes(".") && !trimmed.includes(" ")
    ? `https://${trimmed}`
    : "";
  if (!withScheme) return "";
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (isVertexGroundingRedirect(parsed)) return "";
    if (!parsed.pathname || parsed.pathname === "/") return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

export function canonicalizeRecipeUrl(rawUrl: string): string {
  const specific = normalizeSpecificHttpUrl(rawUrl);
  if (!specific) return "";
  try {
    const parsed = new URL(specific);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    if (pathname === "/") return "";

    const keptParams = new URLSearchParams();
    for (const [key, value] of parsed.searchParams.entries()) {
      const lowerKey = key.toLowerCase();
      if (lowerKey.startsWith("utm_") || TRACKING_QUERY_PARAMS.has(lowerKey)) {
        continue;
      }
      keptParams.append(key, value);
    }
    keptParams.sort();
    const search = keptParams.toString();
    return `${parsed.protocol}//${host}${pathname}${search ? `?${search}` : ""}`;
  } catch {
    return "";
  }
}

export function cleanBaseRecipeQuery(rawQuery: string): string {
  const normalized = (rawQuery || "").replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  const stripped = normalized.replace(/(?:\s+recipes?)+$/i, "").trim();
  return stripped || normalized;
}

export function buildWebSearchQueries(
  query: string,
  mode: SearchFocusMode = "all",
  offset = 0
): WebSearchQuerySpec[] {
  const base = cleanBaseRecipeQuery(query);
  if (!base) return [];

  const page = Math.floor(Math.max(0, offset) / 5) + 1;

  if (mode === "authentic") {
    if (page > 1) {
      return [{ bucket: "web", q: `${base} traditional authentic recipe`, num: 10, page }];
    }
    return [
      { bucket: "web", q: `${base} traditional authentic recipe`, num: 10, page: 1 },
      { bucket: "community", q: `site:reddit.com ${base} authentic OR traditional OR recipe`, num: 6, page: 1 },
      { bucket: "video", q: `site:youtube.com ${base} authentic recipe`, num: 5, page: 1 },
    ];
  }

  if (mode === "community") {
    if (page > 1) {
      return [{ bucket: "web", q: `${base} recipe reddit OR homemade`, num: 10, page }];
    }
    return [
      { bucket: "community", q: `site:reddit.com ${base} recipe`, num: 8, page: 1 },
      { bucket: "web", q: `${base} best homemade recipe`, num: 8, page: 1 },
      { bucket: "video", q: `site:youtube.com ${base} recipe`, num: 5, page: 1 },
    ];
  }

  if (mode === "quick") {
    if (page > 1) {
      return [{ bucket: "web", q: `${base} easy quick recipe`, num: 10, page }];
    }
    return [
      { bucket: "web", q: `${base} easy quick recipe`, num: 10, page: 1 },
      { bucket: "web", q: `${base} simple weeknight recipe`, num: 6, page: 1 },
    ];
  }

  // Default: "all"
  if (page > 1) {
    return [{ bucket: "web", q: `${base} recipe`, num: 10, page }];
  }
  return [
    { bucket: "web", q: `${base} recipe`, num: 10, page: 1 },
    { bucket: "community", q: `site:reddit.com ${base} recipe`, num: 6, page: 1 },
    { bucket: "video", q: `site:youtube.com ${base} recipe`, num: 5, page: 1 },
  ];
}

export function isPaywalledRecipeUrl(rawUrl: string): boolean {
  const host = getHostname(rawUrl);
  if (!host) return false;

  for (const domain of PAYWALLED_RECIPE_DOMAINS) {
    if (matchesDomain(host, domain)) {
      return true;
    }
  }

  return false;
}

export function isPaywalledSourceName(source?: string): boolean {
  const trimmed = (source || "").trim();
  if (!trimmed) return false;
  return /\b(?:nyt\s+cooking|new\s+york\s+times|america'?s\s+test\s+kitchen|cook'?s\s+illustrated|cook'?s\s+country|bon\s+app[eé]tit|epicurious|milk\s+street|washington\s+post|wall\s+street\s+journal|masterclass)\b/i.test(
    trimmed
  );
}

export function isScrapeableRecipeUrl(rawUrl: string): boolean {
  const specific = normalizeSpecificHttpUrl(rawUrl);
  if (!specific) return false;
  if (isJamieOliverContent(specific)) return false;
  if (isPaywalledRecipeUrl(specific)) return false;

  const lower = specific.toLowerCase();
  if (lower.endsWith(".pdf") || lower.includes(".pdf?")) return false;

  const host = getHostname(specific);
  if (!host) return false;

  for (const blocked of NON_SCRAPEABLE_DOMAINS) {
    if (blocked.endsWith(".")) {
      if (host.includes(blocked)) return false;
    } else if (matchesDomain(host, blocked)) {
      return false;
    }
  }

  return true;
}

export function isFastScrapeableRecipeUrl(rawUrl: string): boolean {
  if (!isScrapeableRecipeUrl(rawUrl)) return false;
  if (isPaywalledRecipeUrl(rawUrl)) return false;
  const host = getHostname(rawUrl);
  if (!host) return false;

  for (const domain of BOT_SENSITIVE_OPEN_DOMAINS) {
    if (matchesDomain(host, domain)) {
      return false;
    }
  }

  return true;
}

export function isTrustedCulinaryDomain(rawUrl: string): boolean {
  const host = getHostname(rawUrl);
  if (!host) return false;
  for (const domain of Object.keys(TRUSTED_CULINARY_SOURCES)) {
    if (matchesDomain(host, domain.replace(/^www\./i, ""))) {
      return true;
    }
  }
  return false;
}

export function scoreWebCandidate(
  candidate: WebSearchCandidate,
  mode: SearchFocusMode = "all"
): number {
  if (isJamieOliverContent(`${candidate.url} ${candidate.title} ${candidate.snippet}`)) {
    return -1000;
  }
  if (isPaywalledRecipeUrl(candidate.url)) {
    return -1000;
  }

  let score = 0;
  const host = getHostname(candidate.url);
  const path = (() => {
    try {
      return new URL(candidate.url).pathname.toLowerCase();
    } catch {
      return "";
    }
  })();
  const text = `${candidate.title} ${candidate.snippet}`.toLowerCase();

  if (host && isTrustedCulinaryDomain(candidate.url)) {
    score += 40;
  }

  if (candidate.bucket === "web" && isFastScrapeableRecipeUrl(candidate.url)) {
    score += 15;
  }

  if (typeof candidate.rating === "number" && candidate.rating >= 4.5) {
    score += 15;
  }

  if (typeof candidate.ratingCount === "number") {
    if (candidate.ratingCount >= 500) {
      score += 20;
    } else if (candidate.ratingCount >= 50) {
      score += 10;
    }
  }

  const hasAuthenticSignals =
    /\b(?:authentic|traditional|original|classic|homemade|from scratch|cafe style|café style|hyderabadi|dum|khoya|mawa|slow)\b/i.test(
      text
    );
  if (hasAuthenticSignals) {
    score += 10;
    if (mode === "authentic") {
      score += 10;
    }
  }

  const hasShortcutSignals =
    /\b(?:5-minute|5 minute|shortcut|hack|lazy|3-ingredient|instant)\b/i.test(text);
  if (hasShortcutSignals) {
    if (mode === "authentic") {
      score -= 20;
    } else if (mode === "all") {
      score -= 10;
    }
  }

  if (mode === "quick") {
    if (/\b(?:quick|easy|15 min|20 min|30 min|weeknight|simple)\b/i.test(text)) {
      score += 18;
    }
  }

  if (
    /\/top-\d+-|\/best-.*-recipes?|\broundup\b|\bcollection\b|\b\d+\s+best\b/i.test(
      `${path} ${text}`
    )
  ) {
    score -= 30;
  }

  return score;
}

export function formatSourceFromUrl(rawUrl: string, title?: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();

    for (const [domain, label] of Object.entries(TRUSTED_CULINARY_SOURCES)) {
      if (matchesDomain(host, domain)) {
        return label;
      }
    }

    if (matchesDomain(host, "reddit.com") || matchesDomain(host, "redd.it")) {
      const subMatch = parsed.pathname.match(/\/r\/([A-Za-z0-9_]+)/i);
      if (subMatch?.[1]) {
        return `Reddit · r/${subMatch[1]}`;
      }
      return "Reddit";
    }

    if (matchesDomain(host, "youtube.com") || matchesDomain(host, "youtu.be")) {
      const rawTitle = (title || "").trim();
      if (rawTitle) {
        const cleanTitle = rawTitle.replace(/\s*-\s*YouTube$/i, "").trim();
        const parts = cleanTitle.split(/\s+(?:\||by)\s+/i);
        const maybeChannel = parts.length > 1 ? parts[parts.length - 1].trim() : "";
        if (
          maybeChannel &&
          maybeChannel.length >= 3 &&
          maybeChannel.length <= 36 &&
          !/^(?:shorts?|recipe|official)$/i.test(maybeChannel)
        ) {
          return `${maybeChannel} (YouTube)`;
        }
      }
      return "YouTube";
    }

    const base = host.split(".")[0] || host;
    if (!base) return "Web Recipe";
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return "Web Recipe";
  }
}

export async function searchWebResults(options: {
  query: string;
  num: number;
  page?: number;
  bucket?: WebSearchBucket;
  serperApiKey?: string;
  braveApiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<{ candidates: WebSearchCandidate[]; provider: "serper" | "brave" | "none" }> {
  const query = (options.query || "").trim();
  const serperKey = (options.serperApiKey || "").trim();
  const braveKey = (options.braveApiKey || "").trim();
  const bucket: WebSearchBucket = options.bucket || "web";
  const page = Math.max(1, Math.floor(options.page || 1));
  const num = Math.max(1, Math.min(20, Math.floor(options.num || 10)));
  const timeoutMs = options.timeoutMs ?? 5_000;
  const deadlineAt = Date.now() + timeoutMs;
  const fetchImpl = resolveFetch(options.fetchImpl);

  if (!query || (!serperKey && !braveKey)) {
    return { candidates: [], provider: "none" };
  }

  const filterCandidates = (rawList: WebSearchCandidate[]): WebSearchCandidate[] =>
    rawList.filter((item) => {
      if (!normalizeSpecificHttpUrl(item.url)) return false;
      if (isPaywalledRecipeUrl(item.url)) return false;
      if (isJamieOliverContent(`${item.url} ${item.title} ${item.snippet}`)) return false;
      return true;
    });

  if (serperKey) {
    const serperTimeoutMs = Math.max(400, deadlineAt - Date.now());
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), serperTimeoutMs);
    try {
      const res = await fetchImpl("https://google.serper.dev/search", {
        method: "POST",
        headers: {
          "X-API-KEY": serperKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ q: query, num, page }),
        signal: controller.signal,
      });

      if (res.ok) {
        const data = (await res.json()) as {
          organic?: Array<{
            title?: string;
            link?: string;
            snippet?: string;
            rating?: number;
            ratingCount?: number;
          }>;
        };
        const organic = Array.isArray(data?.organic) ? data.organic : [];
        const mapped: WebSearchCandidate[] = organic.map((item) => ({
          url: String(item?.link || "").trim(),
          title: String(item?.title || "").trim(),
          snippet: String(item?.snippet || "").trim(),
          bucket,
          rating: typeof item?.rating === "number" ? item.rating : undefined,
          ratingCount: typeof item?.ratingCount === "number" ? item.ratingCount : undefined,
        }));
        const filtered = filterCandidates(mapped);
        if (filtered.length > 0 || !braveKey) {
          return { candidates: filtered, provider: "serper" };
        }
      } else {
        await res.body?.cancel().catch(() => {});
      }
    } catch {
      // Fall through to Brave if configured
    } finally {
      clearTimeout(timer);
    }
  }

  if (braveKey) {
    const remaining = deadlineAt - Date.now();
    if (remaining < 400) {
      return { candidates: [], provider: "none" };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);
    try {
      const params = new URLSearchParams({
        q: query,
        count: String(num),
        offset: String(Math.max(0, page - 1)),
        safesearch: "strict",
      });
      const res = await fetchImpl(
        `https://api.search.brave.com/res/v1/web/search?${params.toString()}`,
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            "X-Subscription-Token": braveKey,
          },
          signal: controller.signal,
        }
      );

      if (res.ok) {
        const data = (await res.json()) as {
          web?: {
            results?: Array<{
              url?: string;
              title?: string;
              description?: string;
            }>;
          };
        };
        const results = Array.isArray(data?.web?.results) ? data.web.results : [];
        const mapped: WebSearchCandidate[] = results.map((item) => ({
          url: String(item?.url || "").trim(),
          title: String(item?.title || "").trim(),
          snippet: String(item?.description || "").trim(),
          bucket,
        }));
        return { candidates: filterCandidates(mapped), provider: "brave" };
      } else {
        await res.body?.cancel().catch(() => {});
      }
    } catch {
      // ignore error and return empty
    } finally {
      clearTimeout(timer);
    }
  }

  return { candidates: [], provider: "none" };
}

const SAFE_HALAL_PHRASE_PATTERNS: RegExp[] = [
  /\b(?:beef|turkey|chicken|lamb|halal|vegan|vegetarian|plant-based|tempeh|coconut|soy)\s+bacon\b/gi,
  /\b(?:halal|beef|turkey|chicken|lamb)\s+(?:pepperoni|chorizo|ham|sausage|salami)\b/gi,
  /\b(?:halal|beef|fish|vegan|plant|kosher)\s+gelatine?\b/gi,
  /\b(?:ginger|root|birch)\s+beer\b/gi,
  /\b(?:red|white|rice|sherry|champagne|apple\s+cider)?\s*wine\s+vinegar\b/gi,
  /\bsherry\s+vinegar\b/gi,
  /\bchampagne\s+(?:vinegar|grapes?|mangoe?s?)\b/gi,
  /\bmirin\b/gi,
  /\b(?:alcohol-free|non-alcoholic|zero-proof)\s+[a-z]+\b/gi,
  /\bbourbon\s+vanilla\b/gi,
  /\bvanilla\s+bourbon\b/gi,
  /\brum\s+extract\b/gi,
  /\bfor\s+the\s+sake\s+of\b/gi,
];

const NON_HALAL_PORK_RE =
  /\b(?:pork|bacon|ham|gammon|prosciutto|pancetta|guanciale|lard|chorizo|pepperoni|salami|gelatin|gelatine|spareribs?|pork\s+belly|carnitas|al\s+pastor)\b/i;

const NON_HALAL_ALCOHOL_RE =
  /\b(?:wine|beer|ale|stout|lager|bourbon|whiskey|whisky|scotch|vodka|rum|brandy|cognac|sake|sherry|marsala|champagne|prosecco|tequila|gin|vermouth|liqueur|amaretto|kahl[uú]a|kirsch|grand\s+marnier|cointreau|triple\s+sec|shaoxing|hard\s+cider)\b/i;

export function isLikelyNonHalalRecipe(recipe: {
  title?: string;
  description?: string;
  ingredients?: Array<{ name?: string }>;
  instructions?: string[];
}): boolean {
  const parts: string[] = [];
  if (recipe.title) parts.push(recipe.title);
  if (recipe.description) parts.push(recipe.description);
  if (Array.isArray(recipe.ingredients)) {
    for (const ing of recipe.ingredients) {
      if (ing?.name) parts.push(ing.name);
    }
  }
  if (Array.isArray(recipe.instructions)) {
    for (const step of recipe.instructions) {
      if (step) parts.push(step);
    }
  }

  let sanitized = parts.join(" \n ");
  for (const safePattern of SAFE_HALAL_PHRASE_PATTERNS) {
    safePattern.lastIndex = 0;
    sanitized = sanitized.replace(safePattern, " ");
  }

  return NON_HALAL_PORK_RE.test(sanitized) || NON_HALAL_ALCOHOL_RE.test(sanitized);
}

export function normalizeRecipeCuisine(raw?: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "Other";

  const exact = VALID_CUISINES.find((c) => c.toLowerCase() === trimmed.toLowerCase());
  if (exact) return exact;

  const lower = trimmed.toLowerCase();
  if (
    /\b(?:desi|indian|pakistani|hyderabadi|south\s+asian|bangladeshi|punjabi|mughlai|gujarati|kashmiri|irani\s+cafe|mumbai)\b/.test(
      lower
    )
  ) {
    return "Desi";
  }
  if (/\b(?:persian|iranian)\b/.test(lower)) return "Persian";
  if (
    /\b(?:middle\s+eastern|lebanese|arab|arabic|turkish|levantine|syrian|yemeni|moroccan|egyptian|palestinian|iraqi|afghan)\b/.test(
      lower
    )
  ) {
    return "Middle Eastern";
  }
  if (/\b(?:thai)\b/.test(lower)) return "Thai";
  if (/\b(?:japanese|ramen|sushi|izakaya)\b/.test(lower)) return "Japanese";
  if (/\b(?:french|provencal|bistro)\b/.test(lower)) return "French";
  if (/\b(?:italian|sicilian|neapolitan|tuscan)\b/.test(lower)) return "Italian";
  if (/\b(?:mexican|tex-mex|oaxacan)\b/.test(lower)) return "Mexican";
  if (/\b(?:mediterranean|greek|spanish|tapas)\b/.test(lower)) return "Mediterranean";
  if (/\b(?:caribbean|jamaican|trinidadian|cuban|puerto\s+rican)\b/.test(lower)) return "Caribbean";
  if (
    /\b(?:asian|chinese|korean|vietnamese|cantonese|sichuan|malaysian|indonesian|filipino|taiwanese)\b/.test(
      lower
    )
  ) {
    return "Asian";
  }
  if (/\b(?:american|southern|cajun|creole|bbq|barbecue)\b/.test(lower)) return "American";

  return "Other";
}

export function normalizeRecipeMealType(raw?: string, title?: string): ValidMealType {
  const rawClean = (raw || "").trim();
  const titleClean = (title || "").trim();
  const exact = VALID_MEAL_TYPES.find((m) => m.toLowerCase() === rawClean.toLowerCase());
  if (exact) return exact;

  const lowerRaw = rawClean.toLowerCase();
  if (lowerRaw === "appetizer" || /\b(?:appetizer|starter|hors d'oeuvre|dip)\b/.test(lowerRaw)) {
    return "Starter";
  }
  if (
    /\b(?:beverage|drink|tea|coffee|chai|lassi|smoothie|cocktail|mocktail|juice|lemonade|latte|shake)\b/.test(
      lowerRaw
    )
  ) {
    return "Drink";
  }
  if (/\b(?:dessert|sweet|pastry|cake|cookie|pudding|mithai|halwa|kheer|ice cream)\b/.test(lowerRaw)) {
    return "Dessert";
  }
  if (/\b(?:snack|bite|chaat)\b/.test(lowerRaw)) {
    return "Snack";
  }
  if (/\b(?:side|salad|bread|naan|roti|chutney|condiment|sauce)\b/.test(lowerRaw)) {
    return "Side";
  }

  if (titleClean) {
    const lowerTitle = titleClean.toLowerCase();
    if (/\b(?:chai|tea|coffee|latte|lassi|smoothie|lemonade|mocktail|juice|sherbet|sharbat|kahwa)\b/.test(lowerTitle)) {
      return "Drink";
    }
  }

  return "Main";
}

export function isCleanExtractedImageUrl(raw?: string): boolean {
  const trimmed = (raw || "").trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;

  const lower = trimmed.toLowerCase();
  if (
    lower.endsWith(".svg") ||
    lower.includes(".svg/") ||
    lower.endsWith(".gif") ||
    lower.endsWith(".pdf") ||
    lower.includes("logo") ||
    lower.includes("avatar") ||
    lower.includes("placeholder") ||
    lower.includes("icon") ||
    lower.includes("150x150")
  ) {
    return false;
  }

  const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
  for (const blocked of BLOCKED_IMAGE_DOMAINS) {
    if (matchesDomain(host, blocked)) {
      return false;
    }
  }

  return true;
}

export function extractYouTubeThumbnailUrl(rawUrl: string): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return "";

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "";
  }

  const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
  let videoId = "";

  if (matchesDomain(host, "youtu.be")) {
    videoId = parsed.pathname.replace(/^\/+/, "").split("/")[0] || "";
  } else if (matchesDomain(host, "youtube.com")) {
    const queryV = parsed.searchParams.get("v");
    if (queryV) {
      videoId = queryV.trim();
    } else {
      const pathMatch = parsed.pathname.match(/\/(?:shorts|embed)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
      if (pathMatch?.[1]) {
        videoId = pathMatch[1];
      }
    }
  }

  return /^[A-Za-z0-9_-]{11}$/.test(videoId)
    ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
    : "";
}
