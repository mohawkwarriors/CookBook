import { Recipe } from "../types";

const PROTECTED_SINGULARS = new Set([
  "hummus",
  "couscous",
  "asparagus",
  "citrus",
  "hibiscus",
  "lemongrass",
  "watercress",
  "tapas",
  "texas",
  "christmas",
  "swiss",
  "bass",
  "glass",
  "grass",
  "baba",
]);

/**
 * Strips combining diacritics and normalizes text for fast, accent-insensitive matching
 * (e.g. "jalapeno" matches "Jalapeño", "creme" matches "Crème").
 */
export function normalizeSearchText(text: string): string {
  return (text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Normalizes punctuation and hyphens for word-level token matching
 * (e.g. "za'atar" -> "zaatar", "stir-fry" -> "stir fry").
 */
export function normalizeTokenText(text: string): string {
  return normalizeSearchText(text)
    .replace(/['’`]/g, "")
    .replace(/[-_/.,!?;:()[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stemNormalizedToken(token: string): string {
  if (token.length <= 3) return token;
  if (PROTECTED_SINGULARS.has(token)) return token;
  if (/(?:ss|us|is)$/i.test(token)) return token;

  if (/(?:cookie|brownie|smoothie|veggie|calorie|calzone|pie)s$/i.test(token)) {
    return token.slice(0, -1);
  }
  if (/ies$/i.test(token) && token.length >= 5) {
    return `${token.slice(0, -3)}y`;
  }
  if (/[bcdfghjklmnpqrstvwxyz]oes$/i.test(token) && token.length >= 5) {
    return token.slice(0, -2);
  }
  if (/ves$/i.test(token) && token.length >= 5) {
    return `${token.slice(0, -3)}f`;
  }
  if (/(?:sh|ch|x|z)es$/i.test(token) && token.length >= 5) {
    return token.slice(0, -2);
  }
  if (/s$/i.test(token) && token.length >= 4) {
    return token.slice(0, -1);
  }
  return token;
}

/**
 * Lightweight culinary plural/singular stemmer that preserves words naturally
 * ending in -ss, -us, -is (e.g. hummus, couscous, asparagus, lemongrass).
 */
export function stemCulinaryToken(rawToken: string): string {
  const token = normalizeTokenText(rawToken).split(" ")[0] || "";
  return stemNormalizedToken(token);
}

function isWithinEditDistanceOneNormalized(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a.length < 5 || b.length < 5) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a === b) return true;

  const sameStart = a[0] === b[0];
  const leadingTranspose = a[0] === b[1] && a[1] === b[0];
  if (!sameStart && !leadingTranspose) {
    return false;
  }

  if (a.length === b.length) {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    if (i === a.length) return true;
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    if (
      i + 1 < a.length &&
      a[i] === b[i + 1] &&
      a[i + 1] === b[i] &&
      a.slice(i + 2) === b.slice(i + 2)
    ) {
      return true;
    }
    return false;
  }

  const shorter = a.length < b.length ? a : b;
  const longer = a.length < b.length ? b : a;
  let i = 0;
  while (i < shorter.length && shorter[i] === longer[i]) i++;
  return shorter.slice(i) === longer.slice(i + 1);
}

/**
 * Checks whether two words (both length >= 5) are within Damerau-Levenshtein distance 1
 * (single insertion, deletion, substitution, or adjacent transposition).
 * Enforces leading-character guardrails so short unrelated words never false-match.
 */
export function isWithinEditDistanceOne(rawA: string, rawB: string): boolean {
  return isWithinEditDistanceOneNormalized(
    normalizeTokenText(rawA),
    normalizeTokenText(rawB)
  );
}

function collectWordsAndStems(alreadyNormalizedText: string): {
  words: Set<string>;
  stems: Set<string>;
  longWords: string[];
} {
  const words = new Set<string>();
  const stems = new Set<string>();
  const longWords: string[] = [];
  if (!alreadyNormalizedText) return { words, stems, longWords };

  const tokens = alreadyNormalizedText.split(/\s+/);
  for (const token of tokens) {
    if (!token) continue;
    if (!words.has(token)) {
      words.add(token);
      if (token.length >= 5) {
        longWords.push(token);
      }
      const stem = stemNormalizedToken(token);
      if (stem) {
        stems.add(stem);
      }
    }
  }
  return { words, stems, longWords };
}

/**
 * Builds a precomputed search haystack per Recipe keyed by object reference.
 * Keying by Recipe identity guarantees zero collisions even for unsaved/generated recipes without an id.
 */
export function buildRecipeSearchIndex(recipes: Recipe[]): Map<Recipe, string> {
  const index = new Map<Recipe, string>();

  for (const recipe of recipes) {
    const parts: string[] = [];
    if (typeof recipe.title === "string" && recipe.title) parts.push(recipe.title);
    if (typeof recipe.description === "string" && recipe.description) parts.push(recipe.description);
    if (typeof recipe.cuisine === "string" && recipe.cuisine) parts.push(recipe.cuisine);
    if (typeof recipe.mealType === "string" && recipe.mealType) parts.push(recipe.mealType);
    if (typeof recipe.notes === "string" && recipe.notes) parts.push(recipe.notes);

    if (Array.isArray(recipe.ingredients)) {
      for (const ing of recipe.ingredients) {
        if (ing && typeof ing.name === "string" && ing.name) {
          parts.push(ing.name);
        }
        if (ing && typeof ing.group === "string" && ing.group) {
          parts.push(ing.group);
        }
      }
    }

    index.set(recipe, normalizeSearchText(parts.join(" ")));
  }

  return index;
}

/**
 * Splits a search query into whitespace-separated tokens and checks whether EVERY token
 * appears in the precomputed haystack (supporting accent-folding, hyphen/apostrophe folding,
 * culinary plural stemming, and edit-distance-1 typo tolerance for tokens >= 5 chars).
 */
const APOSTROPHE_RE = /['’`]/g;
const PUNCT_TO_SPACE_RE = /[-_/.,!?;:()[\]{}]+/g;
const ANY_PUNCT_RE = /['’`\-_/.,!?;:()[\]{}]/;

export function matchesSearchQuery(haystack: string, rawQuery: string): boolean {
  const normalizedQuery = normalizeSearchText(rawQuery);
  if (!normalizedQuery) return true;

  const tokens = normalizedQuery.split(/\s+/);
  let punctuationFoldedHaystack: string | null = null;
  let cachedWords: string[] | null = null;

  for (const token of tokens) {
    if (!token) continue;
    if (haystack.includes(token)) continue;

    if (punctuationFoldedHaystack === null) {
      punctuationFoldedHaystack = ANY_PUNCT_RE.test(haystack)
        ? haystack.replace(APOSTROPHE_RE, "").replace(PUNCT_TO_SPACE_RE, " ")
        : haystack;
    }

    const cleanToken = ANY_PUNCT_RE.test(token)
      ? token.replace(APOSTROPHE_RE, "").replace(PUNCT_TO_SPACE_RE, " ").trim()
      : token;
    if (!cleanToken) continue;
    if (punctuationFoldedHaystack !== haystack && punctuationFoldedHaystack.includes(cleanToken)) {
      continue;
    }

    const qStem = stemNormalizedToken(cleanToken);
    if (qStem && qStem !== cleanToken && punctuationFoldedHaystack.includes(qStem)) {
      continue;
    }

    if (cachedWords === null) {
      cachedWords = punctuationFoldedHaystack.split(/\s+/);
    }

    const firstChar = cleanToken[0];
    const secondChar = cleanToken[1];
    const checkFuzzy = cleanToken.length >= 5;
    let tokenMatched = false;

    for (let idx = 0; idx < cachedWords.length; idx++) {
      const word = cachedWords[idx];
      if (!word) continue;
      const w0 = word[0];
      const couldMatchStem = w0 === firstChar;
      const couldMatchTranspose = checkFuzzy && w0 === secondChar && word[1] === firstChar;
      if (!couldMatchStem && !couldMatchTranspose) continue;

      if (couldMatchStem && qStem && stemNormalizedToken(word) === qStem) {
        tokenMatched = true;
        break;
      }
      if (
        checkFuzzy &&
        word.length >= 5 &&
        Math.abs(word.length - cleanToken.length) <= 1 &&
        isWithinEditDistanceOneNormalized(cleanToken, word)
      ) {
        tokenMatched = true;
        break;
      }
    }
    if (!tokenMatched) return false;
  }

  return true;
}

export interface WeightedRecipeSearchEntry {
  titleNorm: string;
  titleWords: Set<string>;
  titleStems: Set<string>;
  metaNorm: string;
  metaWords: Set<string>;
  metaStems: Set<string>;
  ingredientNorm: string;
  ingredientWords: Set<string>;
  ingredientStems: Set<string>;
  bodyNorm: string;
  bodyWords: Set<string>;
  bodyStems: Set<string>;
  allRaw: string;
  salientLongTokens: string[];
}

export function buildWeightedRecipeSearchIndex(
  recipes: Recipe[]
): Map<Recipe, WeightedRecipeSearchEntry> {
  const index = new Map<Recipe, WeightedRecipeSearchEntry>();

  for (const recipe of recipes) {
    const titleNorm = normalizeTokenText(recipe.title || "");
    const metaNorm = normalizeTokenText(
      [recipe.cuisine || "", recipe.mealType || ""].filter(Boolean).join(" ")
    );

    const ingParts: string[] = [];
    if (Array.isArray(recipe.ingredients)) {
      for (const ing of recipe.ingredients) {
        if (ing && typeof ing.name === "string" && ing.name) {
          ingParts.push(ing.name);
        }
        if (ing && typeof ing.group === "string" && ing.group) {
          ingParts.push(ing.group);
        }
      }
    }
    const ingredientNorm = normalizeTokenText(ingParts.join(" "));
    const bodyNorm = normalizeTokenText(
      [recipe.description || "", recipe.notes || ""].filter(Boolean).join(" ")
    );

    const titleData = collectWordsAndStems(titleNorm);
    const metaData = collectWordsAndStems(metaNorm);
    const ingData = collectWordsAndStems(ingredientNorm);
    const bodyData = collectWordsAndStems(bodyNorm);

    const salientSet = new Set<string>();
    const salientLongTokens: string[] = [];
    for (const w of [...titleData.longWords, ...metaData.longWords, ...ingData.longWords]) {
      if (!salientSet.has(w)) {
        salientSet.add(w);
        salientLongTokens.push(w);
      }
    }

    const allRaw = normalizeSearchText(
      [
        recipe.title || "",
        recipe.description || "",
        recipe.cuisine || "",
        recipe.mealType || "",
        recipe.notes || "",
        ...ingParts,
      ]
        .filter(Boolean)
        .join(" ")
    );

    index.set(recipe, {
      titleNorm,
      titleWords: titleData.words,
      titleStems: titleData.stems,
      metaNorm,
      metaWords: metaData.words,
      metaStems: metaData.stems,
      ingredientNorm,
      ingredientWords: ingData.words,
      ingredientStems: ingData.stems,
      bodyNorm,
      bodyWords: bodyData.words,
      bodyStems: bodyData.stems,
      allRaw,
      salientLongTokens,
    });
  }

  return index;
}

/**
 * Scores a recipe against a search query. Returns 0 if any query token fails to match,
 * otherwise returns a positive relevance score prioritizing title > metadata > ingredients > notes/body.
 */
export function scoreRecipeSearchMatch(
  entry: WeightedRecipeSearchEntry,
  rawQuery: string
): number {
  const cleanQuery = normalizeTokenText(rawQuery);
  if (!cleanQuery) return 1;

  const tokens = cleanQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return 1;

  let score = 0;

  // Phrase bonus for title
  if (entry.titleNorm === cleanQuery) {
    score += 120;
  } else if (entry.titleNorm.startsWith(cleanQuery)) {
    score += 90;
  } else if (entry.titleNorm.includes(cleanQuery)) {
    score += 70;
  }

  for (const token of tokens) {
    const stem = stemNormalizedToken(token);
    let tokenScore = 0;

    if (
      entry.titleWords.has(token) ||
      entry.titleStems.has(stem) ||
      entry.titleNorm.includes(token)
    ) {
      tokenScore = 60;
    } else if (
      entry.metaWords.has(token) ||
      entry.metaStems.has(stem) ||
      entry.metaNorm.includes(token)
    ) {
      tokenScore = 40;
    } else if (
      entry.ingredientWords.has(token) ||
      entry.ingredientStems.has(stem) ||
      entry.ingredientNorm.includes(token)
    ) {
      tokenScore = 35;
    } else if (
      entry.bodyWords.has(token) ||
      entry.bodyStems.has(stem) ||
      entry.bodyNorm.includes(token)
    ) {
      tokenScore = 15;
    } else if (token.length >= 5) {
      for (const salient of entry.salientLongTokens) {
        if (
          Math.abs(salient.length - token.length) <= 1 &&
          (salient[0] === token[0] ||
            (salient[0] === token[1] && salient[1] === token[0])) &&
          isWithinEditDistanceOneNormalized(token, salient)
        ) {
          tokenScore = 10;
          break;
        }
      }
    }

    if (tokenScore === 0) {
      return 0;
    }
    score += tokenScore;
  }

  return score;
}
